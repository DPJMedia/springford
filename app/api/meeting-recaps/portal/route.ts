import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getTenantForApiRoute } from "@/lib/tenant/getTenantForApiRoute";
import { isSameOriginRequest } from "@/lib/http/sameOrigin";
import { recapsEnabled } from "@/lib/meeting-recaps/shared";
import { startRecapPortal, RecapBillingError } from "@/lib/meeting-recaps/billing";
export const runtime = "nodejs";
export async function POST(request: Request) {
  if (!recapsEnabled()) return new NextResponse(null, { status: 404 });
  if (!isSameOriginRequest(request)) return new NextResponse(null, { status: 403 });
  const tenant = await getTenantForApiRoute();
  if (!recapsEnabled(tenant.slug)) return new NextResponse(null, { status: 404 });
  const { data: { user } } = await (await createClient()).auth.getUser();
  if (!user) return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
  try {
    return NextResponse.json(await startRecapPortal(request, tenant, user), { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof RecapBillingError ? error.message : "Could not open billing settings." }, { status: error instanceof RecapBillingError ? error.status : 503 });
  }
}
