import { randomUUID } from 'node:crypto';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { NextRequest, NextResponse } from 'next/server';

const isMissingRecapTable = (error: { code?: string } | null) =>
  error?.code === 'PGRST205' || error?.code === '42P01';
const unavailable = () => NextResponse.json(
  { error: 'Could not verify Meeting Recaps billing. Account deletion is paused; please try again.' },
  { status: 503 },
);
const partialDeletion = () => NextResponse.json(
  { error: 'Account deletion did not finish. Contact an administrator to finish account cleanup before retrying.' },
  { status: 503 },
);

export async function POST(request: NextRequest) {
  let adminClient: ReturnType<typeof createAdminClient> | null = null;
  let targetUser: string | null = null;
  let deletionAttempt: string | null = null;
  let closureSet = false;
  let removalStarted = false;
  let checkingBilling = false;
  try {
    const { userId } = await request.json();
    if (typeof userId !== 'string' || !userId) {
      return NextResponse.json({ error: 'User ID is required' }, { status: 400 });
    }
    targetUser = userId;
    const supabase = await createClient();
    const { data: { user: currentUser } } = await supabase.auth.getUser();
    if (!currentUser) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const { data: currentProfile } = await supabase
      .from('user_profiles').select('is_super_admin').eq('id', currentUser.id).single();
    if (!currentProfile?.is_super_admin) {
      return NextResponse.json({ error: 'Unauthorized - Super Admin access required' }, { status: 403 });
    }

    // Authorize before any service-role lookup or side effect. Never delete the
    // account/entitlement mapping while Stripe may still charge its owner.
    checkingBilling = true;
    adminClient = createAdminClient();
    const subscription = await adminClient.from('meeting_recap_subscriptions')
      .select('status').eq('user_id', userId).maybeSingle();
    const subscriptionsMissing = isMissingRecapTable(subscription.error);
    if (subscription.error && !subscriptionsMissing) return unavailable();
    if (subscription.data && !['canceled', 'incomplete_expired'].includes(subscription.data.status)) {
      return NextResponse.json(
        { error: 'Cancel Meeting Recaps billing before deleting this account.' }, { status: 409 },
      );
    }
    const checkouts = await adminClient.from('meeting_recap_checkouts')
      .select('session_id,expires_at').eq('user_id', userId);
    const checkoutsMissing = isMissingRecapTable(checkouts.error);
    if (checkouts.error && !checkoutsMissing) return unavailable();
    if (checkouts.data?.some(checkout => {
      const expires = Date.parse(checkout.expires_at || '');
      return !checkout.session_id || !Number.isFinite(expires) || expires > Date.now();
    })) {
      return NextResponse.json(
        { error: 'Finish or expire the pending Meeting Recaps checkout before deleting this account.' }, { status: 409 },
      );
    }
    // Before this feature's migration neither ledger exists, so retain the
    // legacy deletion flow. A partial/missing migration otherwise fails closed.
    if (!subscriptionsMissing || !checkoutsMissing) {
      deletionAttempt = randomUUID();
      const { data, error } = await adminClient.rpc('begin_meeting_recap_account_deletion', {
        p_user: userId, p_attempt: deletionAttempt,
      });
      if (error || !data) return unavailable();
      if (!data.ok) {
        const message = data.reason === 'subscription_active'
          ? 'Cancel Meeting Recaps billing before deleting this account.'
          : data.reason === 'checkout_pending'
            ? 'Finish or expire the pending Meeting Recaps checkout before deleting this account.'
            : data.reason === 'deletion_in_progress'
              ? 'Account deletion is already in progress. Contact an administrator to finish cleanup.'
              : null;
        return message ? NextResponse.json({ error: message }, { status: 409 }) : unavailable();
      }
      closureSet = true;
    }
    checkingBilling = false;

    const { data: userProfile, error: fetchError } = await supabase
      .from('user_profiles').select('avatar_url').eq('id', userId).single();
    if (fetchError) console.error('Error fetching user profile:', fetchError);
    if (userProfile?.avatar_url) {
      try {
        const fileName = userProfile.avatar_url.split('/').pop();
        if (fileName) {
          removalStarted = true;
          await supabase.storage.from('avatars').remove([fileName]);
        }
      } catch (storageError) {
        console.error('Error deleting avatar:', storageError);
      }
    }

    // Once a destructive request starts, keep the closure fence on an uncertain
    // failure. Reopening checkout after a partial deletion would be unsafe.
    removalStarted = true;
    const { error: deleteError } = await supabase.rpc('delete_user_as_admin', { user_id_to_delete: userId });
    if (deleteError) {
      console.error('Error deleting user via RPC:', deleteError);
      return closureSet ? partialDeletion() : NextResponse.json(
        { error: `Failed to delete user: ${deleteError.message}` }, { status: 500 },
      );
    }
    const { error: authDeleteError } = await adminClient.auth.admin.deleteUser(userId);
    if (authDeleteError) {
      console.error('Error deleting user from Auth:', authDeleteError);
      return partialDeletion();
    }
    // Successful Auth deletion cascades the closure marker and billing mappings.
    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    if (closureSet && !removalStarted && adminClient && targetUser && deletionAttempt) {
      try {
        await adminClient.rpc('abort_meeting_recap_account_deletion', { p_user: targetUser, p_attempt: deletionAttempt });
      } catch {
        console.error('Could not release the Meeting Recaps account-deletion fence');
      }
    }
    console.error('Error in delete-user API:', error);
    if (closureSet) return partialDeletion();
    if (checkingBilling) return unavailable();
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Internal server error' }, { status: 500 },
    );
  }
}
