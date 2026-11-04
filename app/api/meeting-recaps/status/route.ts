import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getTenantForApiRoute } from "@/lib/tenant/getTenantForApiRoute";
import { recapsEnabled } from "@/lib/meeting-recaps/shared";
import { recapAccountStatus, RecapBillingError } from "@/lib/meeting-recaps/billing";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  if (!recapsEnabled()) return new NextResponse(null, { status: 404 });
  const tenant = await getTenantForApiRoute();
  if (!recapsEnabled(tenant.slug)) return new NextResponse(null, { status: 404 });
  const { data: { user } } = await (await createClient()).auth.getUser();
  if (!user) return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
  try {
    return NextResponse.json(await recapAccountStatus(user, new URL(request.url).searchParams.get("session_id")), { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof RecapBillingError ? error.message : "Could not load your subscription." }, { status: error instanceof RecapBillingError ? error.status : 503 });
  }
}
