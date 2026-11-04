import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ username: "reader" as string | null, exchangeFails: false }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { exchangeCodeForSession: async () => state.exchangeFails ? { data: {}, error: new Error("Expired") } : {
      data: { user: { id: "reader-id", user_metadata: {}, app_metadata: {} }, session: { access_token: "private-access", refresh_token: "private-refresh" } }, error: null,
    } },
    from: () => {
      const query = {
        select: () => query,
        eq: () => query,
        update: () => query,
        maybeSingle: async () => ({ data: { id: "reader-id", username: state.username, full_name: "Reader" }, error: null }),
      };
      return query;
    },
  }),
}));
import { GET } from "../app/auth/callback/route";

beforeEach(() => { state.username = "reader"; state.exchangeFails = false; });
async function callback(params: Record<string, string>, origin = "https://www.springford.press") {
  return GET(new Request(`${origin}/auth/callback?${new URLSearchParams({ code: "one-use-code", ...params })}`));
}
describe("Supabase account callback destinations", () => {
  it("returns a confirmed reader to recap checkout and leaves token cookies to Supabase SSR", async () => {
    const response = await callback({ returnTo: "/meeting-recaps/subscribe?checkout=canceled" });
    expect(response.headers.get("location")).toBe("https://www.springford.press/meeting-recaps/subscribe?checkout=canceled&welcome=1");
    expect(response.headers.get("set-cookie") || "").not.toMatch(/sb-access-token|sb-refresh-token|private-access|private-refresh/);
  });
  it("keeps the same destination on the other publication", async () => {
    const response = await callback({ returnTo: "/meeting-recaps/account" }, "https://www.phoenixville.press");
    expect(response.headers.get("location")).toBe("https://www.phoenixville.press/meeting-recaps/account?welcome=1");
  });
  it.each(["https://evil.test", "//evil.test", "/%5cevil.test"])("does not redirect to %s", async (returnTo) => {
    const response = await callback({ returnTo });
    expect(response.headers.get("location")).toBe("https://www.springford.press/auth/confirm");
  });
  it("preserves the recovery destination before incomplete profile setup", async () => {
    state.username = null;
    const next = "/reset-password?returnTo=%2Fmeeting-recaps%2Fsubscribe";
    const response = await callback({ next });
    expect(response.headers.get("location")).toBe(`https://www.springford.press${next}`);
  });
  it("carries recap checkout through required username setup", async () => {
    state.username = null;
    const response = await callback({ returnTo: "/meeting-recaps/subscribe" });
    const location = new URL(response.headers.get("location")!);
    expect(location.pathname).toBe("/auth/set-username");
    expect(location.searchParams.get("returnTo")).toBe("/meeting-recaps/subscribe");
  });
  it("keeps a safe retry destination after an expired link", async () => {
    state.exchangeFails = true;
    const response = await callback({ returnTo: "/meeting-recaps/subscribe" });
    const location = new URL(response.headers.get("location")!);
    expect(location.pathname).toBe("/auth/auth-code-error");
    expect(location.searchParams.get("returnTo")).toBe("/meeting-recaps/subscribe");
  });
});
