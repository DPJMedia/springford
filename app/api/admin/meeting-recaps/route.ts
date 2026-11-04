import { NextResponse } from "next/server";
import { recapsEnabled } from "@/lib/meeting-recaps/shared";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireTenantAdmin } from "@/lib/api/requireTenantAdmin";
import { getTenantForApiRoute } from "@/lib/tenant/getTenantForApiRoute";
import { recapSettings } from "@/lib/meeting-recaps/server";
import {
  getRecapBillingMode,
  recapBillingConfigured,
  RecapBillingError,
  updateRecapPriceConfiguration,
} from "@/lib/meeting-recaps/billing";
import { isSameOriginRequest } from "@/lib/http/sameOrigin";

export const dynamic = "force-dynamic";
const privateHeaders = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  if (!recapsEnabled()) return new NextResponse(null, { status: 404 });
  const tenant = await getTenantForApiRoute();
  if (!recapsEnabled(tenant.slug)) return new NextResponse(null, { status: 404 });
  const auth = await requireTenantAdmin(tenant.id);
  if (!auth.ok) return auth.response;
  const period = new URL(request.url).searchParams.get("period") || "all";
  if (!["all", "7d", "30d"].includes(period))
    return NextResponse.json({ error: "Choose a valid reporting period." }, { status: 400 });
  const since = period === "all"
    ? null
    : new Date(Date.now() - (period === "7d" ? 7 : 30) * 86400000).toISOString();
  const db = createAdminClient();
  try {
    const [settings, articles, analytics] = await Promise.all([
      recapSettings(),
      db.from("articles")
        .select("id,title,slug,status,meeting_date,meeting_town,sections")
        .eq("tenant_id", tenant.id)
        .contains("sections", ["meeting-recaps"])
        .order("published_at", { ascending: false }),
      // The database aggregates the complete history; PostgREST's row limit
      // cannot silently truncate the funnel. Non-super-admins stay tenant scoped.
      db.rpc("get_meeting_recap_analytics", {
        p_tenant: auth.isSuperAdmin ? null : tenant.id,
        p_since: since,
        p_until: null,
      }),
    ]);
    if (articles.error || analytics.error || !analytics.data)
      return NextResponse.json({ error: "Could not load dashboard" }, { status: 503, headers: privateHeaders });
    return NextResponse.json({
      settings,
      articles: articles.data ?? [],
      ...analytics.data,
      period,
      canConfigure: auth.isSuperAdmin,
      scope: auth.isSuperAdmin ? "network" : "publication",
      billingMode: getRecapBillingMode(),
      billingConfigured: recapBillingConfigured(),
    }, { headers: privateHeaders });
  } catch {
    return NextResponse.json({ error: "Could not load dashboard" }, { status: 503, headers: privateHeaders });
  }
}

export async function PATCH(request: Request) {
  if (!recapsEnabled()) return new NextResponse(null, { status: 404 });
  if (!isSameOriginRequest(request)) return new NextResponse(null, { status: 403 });
  const tenant = await getTenantForApiRoute();
  if (!recapsEnabled(tenant.slug)) return new NextResponse(null, { status: 404 });
  const auth = await requireTenantAdmin(tenant.id);
  if (!auth.ok) return auth.response;
  if (!auth.isSuperAdmin) return new NextResponse(null, { status: 403 });
  let input: Record<string, unknown>;
  try {
    input = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid settings." }, { status: 400 });
  }
  if (!input || typeof input !== "object" || Array.isArray(input))
    return NextResponse.json({ error: "Invalid settings." }, { status: 400 });
  const price = input.monthly_price_cents;
  const free = input.free_recaps;
  if (
    typeof input.version !== "number" || !Number.isInteger(input.version) || input.version < 1 ||
    typeof price !== "number" || !Number.isInteger(price) || price < 100 || price > 100000 ||
    typeof free !== "number" || !Number.isInteger(free) || free < 0 || free > 100 ||
    typeof input.report_email !== "string" || input.report_email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.report_email.trim()) ||
    typeof input.disclaimer !== "string" || input.disclaimer.trim().length < 30 || input.disclaimer.length > 2000 ||
    (input.enabled !== undefined && typeof input.enabled !== "boolean")
  ) return NextResponse.json({ error: "Check the price, allowance, email and disclaimer." }, { status: 400 });
  try {
    // A changed price is created and verified with Stripe before it is shown to
    // readers. Existing subscribers retain their agreed price.
    const previous = await recapSettings();
    if (input.version !== previous.version)
      return NextResponse.json({ error: "Settings changed in another window. Reload and try again." }, { status: 409, headers: privateHeaders });
    const settings = await updateRecapPriceConfiguration(previous, {
      monthly_price_cents: price,
      free_recaps: free,
      report_email: input.report_email.trim(),
      disclaimer: input.disclaimer.trim(),
      ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}),
    });
    return NextResponse.json({ ok: true, settings }, { headers: privateHeaders });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof RecapBillingError ? error.message : "Could not save settings" },
      { status: error instanceof RecapBillingError ? error.status : 503, headers: privateHeaders },
    );
  }
}
