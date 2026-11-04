import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { validLocalRequest, METER_COOKIE } from "@/lib/meeting-recaps/server";
import { isSameOriginRequest } from "@/lib/http/sameOrigin";
export async function POST(request: Request) {
  if (!validLocalRequest(request))
    return new NextResponse(null, { status: 404 });
  if (!isSameOriginRequest(request))
    return new NextResponse(null, { status: 403 });
  const { scenario } = await request.json();
  const db = await createClient();
  if (scenario === "guest") {
    await db.auth.signOut();
    (await cookies()).delete(METER_COOKIE);
  } else if (["reader", "premium", "editor"].includes(scenario)) {
    const { error } = await db.auth.signInWithPassword({
      email: scenario + "@local.press",
      password: "RecapsLocal!26",
    });
    if (error)
      return NextResponse.json({ error: error.message }, { status: 400 });
  } else return new NextResponse(null, { status: 400 });
  return NextResponse.json({ ok: true });
}
