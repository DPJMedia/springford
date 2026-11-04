import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { validLocalRequest } from "@/lib/meeting-recaps/server";
import { isSameOriginRequest } from "@/lib/http/sameOrigin";
export async function POST(request: Request) {
  if (!validLocalRequest(request))
    return new NextResponse(null, { status: 404 });
  if (!isSameOriginRequest(request))
    return new NextResponse(null, { status: 403 });
  const { publication } = await request.json();
  if (!["spring-ford", "phoenixville"].includes(publication))
    return new NextResponse(null, { status: 400 });
  (await cookies()).set("press_local_publication", publication, {
    sameSite: "lax",
    path: "/",
    httpOnly: true,
  });
  return NextResponse.json({ ok: true });
}
