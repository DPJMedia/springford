import { NextResponse } from "next/server";
import { recapsEnabled } from "@/lib/meeting-recaps/shared";
import { recapIdentity } from "@/lib/meeting-recaps/server";
import { startRecapCheckout, RecapBillingError } from "@/lib/meeting-recaps/billing";
import { createAdminClient } from "@/lib/supabase/admin";
import { getTenantForApiRoute } from "@/lib/tenant/getTenantForApiRoute";
import { isSameOriginRequest } from "@/lib/http/sameOrigin";
export const runtime = "nodejs";
export async function POST(request: Request) {
  if (!recapsEnabled()) return new NextResponse(null, { status: 404 });
  if (!isSameOriginRequest(request)) return new NextResponse(null, { status: 403 });
  try {
    const tenant = await getTenantForApiRoute();
    if (!recapsEnabled(tenant.slug)) return new NextResponse(null, { status: 404 });
    const identity = await recapIdentity();
    const { error } = await createAdminClient().from("meeting_recap_events").insert({ event_type: "subscribe_click", subject_key: identity.subject, tenant_id: tenant.id });
    if (error) throw new RecapBillingError("Could not prepare checkout. Please try again.");
    if (!identity.user) return NextResponse.json({ url: "/login?returnTo=" + encodeURIComponent("/meeting-recaps/subscribe") });
    return NextResponse.json(await startRecapCheckout(request, tenant, identity.user), { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    // Never serialize Stripe exceptions: they can include customer or request details.
    return NextResponse.json({ error: error instanceof RecapBillingError ? error.message : "Could not start checkout. Please try again." }, { status: error instanceof RecapBillingError ? error.status : 503 });
  }
}
