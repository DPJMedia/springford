import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getRequestOrigin } from "@/lib/http/getRequestOrigin";
import { safeReturnTo } from "@/lib/auth/returnTo";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const origin = getRequestOrigin(request);
  const code = searchParams.get("code");
  const returnTo = safeReturnTo(searchParams.get("returnTo"), "");
  const next = safeReturnTo(searchParams.get("next"), "");

  if (code) {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error && data.session && data.user) {
      const user = data.user;
      const meta = user.user_metadata || {};
      const provider = user.app_metadata?.provider ?? user.identities?.[0]?.provider ?? "email";
      const { data: profile } = await supabase.from("user_profiles")
        .select("id, username, full_name").eq("id", user.id).maybeSingle();
      const updates: Record<string, unknown> = {};
      const username = typeof meta.username === "string" ? meta.username.trim() : "";
      if (username && !profile?.username?.trim()) updates.username = username;
      const fullName = meta.full_name ?? meta.name;
      if (typeof fullName === "string" && fullName.trim() && (provider === "google" || !profile?.full_name?.trim())) {
        updates.full_name = fullName.trim();
      }
      if (provider === "google") {
        const avatarUrl = meta.avatar_url ?? meta.picture;
        if (typeof avatarUrl === "string") updates.avatar_url = avatarUrl;
      }
      if (Object.keys(updates).length) {
        await supabase.from("user_profiles").update(updates).eq("id", user.id);
      }
      if (searchParams.get("newsletter") === "true" || meta.newsletter_subscribed === true) {
        await supabase.from("user_profiles").update({ newsletter_subscribed: true }).eq("id", user.id);
      }

      // Recovery must reach the password form even if this account has no username yet.
      if (next.split("?")[0] === "/reset-password") {
        return NextResponse.redirect(new URL(next, origin));
      }
      const { data: after } = await supabase.from("user_profiles")
        .select("username").eq("id", user.id).maybeSingle();
      if (!after?.username?.trim()) {
        const params = new URLSearchParams({ returnTo: returnTo || next || "/" });
        return NextResponse.redirect(new URL(`/auth/set-username?${params}`, origin));
      }
      const destination = returnTo || next || "/auth/confirm";
      const url = new URL(destination, origin);
      if (returnTo) url.searchParams.set("welcome", "1");
      // @supabase/ssr owns session cookie encoding and refresh. Do not create parallel raw-token cookies.
      return NextResponse.redirect(url);
    }
  }
  const errorUrl = new URL("/auth/auth-code-error", origin);
  if (returnTo || next) errorUrl.searchParams.set("returnTo", returnTo || next);
  errorUrl.hash = "error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+expired";
  return NextResponse.redirect(errorUrl);
}
