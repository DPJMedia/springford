import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getTenantForApiRoute } from "@/lib/tenant/getTenantForApiRoute";
import { isSameOriginRequest } from "@/lib/http/sameOrigin";
import { recapIdentity } from "@/lib/meeting-recaps/server";
import { recapsEnabled } from "@/lib/meeting-recaps/shared";
export async function POST(request: Request) {
  if (!recapsEnabled()) return new NextResponse(null, { status: 404 });
  if (!isSameOriginRequest(request))
    return new NextResponse(null, { status: 403 });
  try {
    const tenant = await getTenantForApiRoute();
    if (!recapsEnabled(tenant.slug)) return new NextResponse(null, { status: 404 });
    const { articleId } = await request.json();
    if (typeof articleId !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(articleId))
      return NextResponse.json({ error: "Invalid recap" }, { status: 400 });
    const db = createAdminClient();
    const { data: article, error: lookup } = await db
      .from("articles")
      .select("id")
      .eq("id", articleId)
      .eq("tenant_id", tenant.id)
      .eq("status", "published")
      .lte("published_at", new Date().toISOString())
      .contains("sections", ["meeting-recaps"])
      .maybeSingle();
    if (lookup || !article)
      return NextResponse.json({ error: "Recap not found" }, { status: 404 });
    const identity = await recapIdentity();
    const { data, error } = await db.rpc("read_meeting_recap", {
      p_article: articleId,
      p_user: identity.user?.id || null,
      p_guest: identity.guestHash,
    });
    if (error?.message === "Recap not found")
      return NextResponse.json({ error: "Recap not found" }, { status: 404 });
    if (error) throw new Error(error.message);
    return NextResponse.json(data, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    console.error("Recap access failed", error);
    return NextResponse.json(
      { error: "Could not check recap access. Please try again." },
      { status: 503 },
    );
  }
}
