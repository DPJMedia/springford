import {
  createHmac,
  randomUUID,
  timingSafeEqual,
  createHash,
} from "node:crypto";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { recapsEnabled, type RecapSettings } from "./shared";
export const METER_COOKIE = "press_recap_reader";
export function isLocalRecapSandbox() {
  return (
    process.env.MEETING_RECAPS_LOCAL_SANDBOX === "1" &&
    process.env.NODE_ENV !== "production" &&
    !process.env.VERCEL &&
    !process.env.CI &&
    !process.env.NETLIFY &&
    /^http:\/\/(127\.0\.0\.1|localhost):/.test(
      process.env.NEXT_PUBLIC_SUPABASE_URL || "",
    )
  );
}
export function validLocalRequest(request: Request) {
  try {
    return (
      isLocalRecapSandbox() &&
      ["localhost", "127.0.0.1", "[::1]"].includes(
        new URL(request.url).hostname,
      )
    );
  } catch {
    return false;
  }
}
const sign = (id: string) => {
  const secret = process.env.MEETING_RECAP_COOKIE_SECRET;
  if (!secret || secret.length < 32)
    throw new Error("A dedicated Meeting Recaps cookie secret is required");
  return createHmac("sha256", secret)
    .update("recap-reader:" + id)
    .digest("base64url");
};
export async function recapIdentity() {
  const jar = await cookies();
  const value = jar.get(METER_COOKIE)?.value || "";
  const [id, signature] = value.split(".");
  const expected = id ? sign(id) : "";
  const valid =
    /^[a-f0-9-]{36}$/i.test(id || "") &&
    /^[A-Za-z0-9_-]{43}$/.test(signature || "") &&
    timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
  const reader = valid ? id : randomUUID();
  if (!valid)
    jar.set(METER_COOKIE, reader + "." + sign(reader), {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production" && !isLocalRecapSandbox(),
      path: "/",
      maxAge: 31536000,
    });
  const {
    data: { user },
  } = await (await createClient()).auth.getUser();
  return {
    user,
    guestHash: createHash("sha256").update(reader).digest("hex"),
    subject: user
      ? "user:" + user.id
      : "guest:" + createHash("sha256").update(reader).digest("hex"),
  };
}
export async function recapSettings(): Promise<RecapSettings> {
  if (!recapsEnabled()) throw new Error("Meeting Recaps are not enabled");
  const { data, error } = await createAdminClient()
    .from("meeting_recap_settings")
    .select("*")
    .eq("id", "network")
    .single();
  if (error) throw new Error("Could not load recap settings");
  return data;
}
