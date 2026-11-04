import { getTenantForApiRoute } from "@/lib/tenant/getTenantForApiRoute";
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  recapIdentity,
  recapSettings,
  validLocalRequest,
} from "@/lib/meeting-recaps/server";
import { isSameOriginRequest } from "@/lib/http/sameOrigin";
export async function POST(request: Request) {
  if (!validLocalRequest(request) || process.env.MEETING_RECAPS_ALLOW_SIMULATED_BILLING !== "1")
    return new NextResponse(null, { status: 404 });
  if (!isSameOriginRequest(request))
    return new NextResponse(null, { status: 403 });
  const { user, subject } = await recapIdentity();
  if (!user)
    return NextResponse.json({ error: "Sign in first" }, { status: 401 });
  const db = createAdminClient();
  const settings = await recapSettings();
  const { data: existing } = await db
    .from("meeting_recap_subscriptions")
    .select("status,paid_through")
    .eq("user_id", user.id)
    .maybeSingle();
  if (
    existing &&
    ["active", "trialing"].includes(existing.status) &&
    new Date(existing.paid_through) > new Date()
  )
    return NextResponse.json({
      ok: true,
      localTest: true,
      alreadyActive: true,
    });
  const { error } = await db
    .from("meeting_recap_subscriptions")
    .upsert(
      {
        user_id: user.id,
        status: "active",
        paid_through: new Date(Date.now() + 31 * 86400000).toISOString(),
        stripe_subscription_id: null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id" },
    );
  if (error)
    return NextResponse.json(
      { error: "Could not activate test subscription" },
      { status: 503 },
    );
  await db
    .from("meeting_recap_events")
    .insert({
      event_type: "subscription_completed",
      subject_key: subject,
      tenant_id: (await getTenantForApiRoute()).id,
    });
  return NextResponse.json({
    ok: true,
    price: settings.monthly_price_cents,
    localTest: true,
  });
}
