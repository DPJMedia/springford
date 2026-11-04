import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  class RecapBillingError extends Error {
    constructor(message: string, public status = 503) { super(message); }
  }
  return {
    auth: vi.fn(), settings: vi.fn(), rpc: vi.fn(), from: vi.fn(), update: vi.fn(),
    RecapBillingError,
  };
});
vi.mock("@/lib/api/requireTenantAdmin", () => ({ requireTenantAdmin: mocks.auth }));
vi.mock("@/lib/tenant/getTenantForApiRoute", () => ({ getTenantForApiRoute: async () => ({ id: "tenant-a", slug: "spring-ford" }) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: mocks.from, rpc: mocks.rpc }) }));
vi.mock("@/lib/meeting-recaps/server", () => ({ recapSettings: mocks.settings }));
vi.mock("@/lib/meeting-recaps/billing", () => ({
  getRecapBillingMode: () => "test", recapBillingConfigured: () => true,
  RecapBillingError: mocks.RecapBillingError, updateRecapPriceConfiguration: mocks.update,
}));
import { GET, PATCH } from "../app/api/admin/meeting-recaps/route";

const settings = {
  id: "network", monthly_price_cents: 499, free_recaps: 1,
  report_email: "news@dpjmedia.com",
  disclaimer: "Prepared with AI assistance, reviewed by the editorial team, and not official meeting minutes.",
  enabled: true, version: 1,
};
const analytics = {
  totals: { free_read: 7000, paywall_view: 3000, subscribe_click: 300, subscription_completed: 30 },
  events: { free_read: 9000, paywall_view: 8000, subscribe_click: 1200, subscription_completed: 35 },
  unique_readers: 10000,
  subscription_completions: { test: 35, live: 0, local: 0 },
};
function request(path = "", value: unknown = settings) {
  return new Request("http://localhost:3310/api/admin/meeting-recaps" + path, {
    method: "PATCH", headers: { "Content-Type": "application/json", origin: "http://localhost:3310" },
    body: JSON.stringify(value),
  });
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NEXT_PUBLIC_MEETING_RECAPS_ENABLED", "1");
  mocks.auth.mockResolvedValue({ ok: true, isSuperAdmin: true });
  mocks.settings.mockResolvedValue(settings);
  mocks.update.mockResolvedValue(settings);
  mocks.rpc.mockResolvedValue({ data: analytics, error: null });
  const query = {
    select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), contains: vi.fn().mockReturnThis(),
    order: vi.fn().mockResolvedValue({ data: [], error: null }),
  };
  mocks.from.mockReturnValue(query);
});
afterEach(() => vi.unstubAllEnvs());

describe("Meeting Recaps administration", () => {
  it("returns aggregate history with independent reader and event totals, including more than 5000 events", async () => {
    const response = await GET(new Request("http://localhost:3310/api/admin/meeting-recaps"));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.rpc).toHaveBeenCalledWith("get_meeting_recap_analytics", { p_tenant: null, p_since: null, p_until: null });
    expect(await response.json()).toMatchObject({ ...analytics, billingMode: "test", scope: "network", canConfigure: true });
    expect(mocks.from).toHaveBeenCalledTimes(1);
    expect(mocks.from).toHaveBeenCalledWith("articles");
  });
  it("scopes a publication editor to its own tenant and validates the requested date range", async () => {
    mocks.auth.mockResolvedValue({ ok: true, isSuperAdmin: false });
    const response = await GET(new Request("http://localhost:3310/api/admin/meeting-recaps?period=7d"));
    expect(response.status).toBe(200);
    const parameters = mocks.rpc.mock.calls[0][1];
    expect(parameters.p_tenant).toBe("tenant-a");
    expect(Date.now() - new Date(parameters.p_since).valueOf()).toBeCloseTo(7 * 86400000, -3);
    expect(await response.json()).toMatchObject({ scope: "publication", canConfigure: false });
    mocks.rpc.mockClear();
    expect((await GET(new Request("http://localhost:3310/api/admin/meeting-recaps?period=invalid"))).status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("never runs service-role analytics before authorizing staff", async () => {
    mocks.auth.mockResolvedValue({ ok: false, response: new Response(null, { status: 401 }) });
    expect((await GET(new Request("http://localhost:3310/api/admin/meeting-recaps"))).status).toBe(401);
    expect(mocks.from).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.settings).not.toHaveBeenCalled();
  });
  it("reports unavailable aggregates without returning partial or misleading counts", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "unavailable" } });
    const response = await GET(new Request("http://localhost:3310/api/admin/meeting-recaps"));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "Could not load dashboard" });
  });
  it("saves a verified billing configuration, preserving actionable Stripe errors", async () => {
    const response = await PATCH(request("", { ...settings, monthly_price_cents: 799 }));
    expect(response.status).toBe(200);
    expect(mocks.update).toHaveBeenCalledWith(settings, {
      monthly_price_cents: 799, free_recaps: 1, report_email: settings.report_email,
      disclaimer: settings.disclaimer, enabled: true,
    });
    mocks.update.mockRejectedValue(new mocks.RecapBillingError("Settings changed. Reload and try again.", 409));
    const conflict = await PATCH(request());
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toEqual({ error: "Settings changed. Reload and try again." });
  });
  it("rejects forged settings, cross-site writes and non-network editors", async () => {
    const crossSite = request();
    crossSite.headers.set("origin", "https://unrelated.example");
    expect((await PATCH(crossSite)).status).toBe(403);
    for (const invalid of [null, [], { ...settings, monthly_price_cents: true }, { ...settings, free_recaps: "1" }, { ...settings, enabled: "yes" }, { ...settings, report_email: "news@example.com\r\nBcc:someone@example.com" }]) {
      expect((await PATCH(request("", invalid))).status).toBe(400);
    }
    mocks.auth.mockResolvedValue({ ok: true, isSuperAdmin: false });
    expect((await PATCH(request())).status).toBe(403);
    expect(mocks.update).not.toHaveBeenCalled();
  });
  it("rejects a stale editor version before making Stripe or settings changes", async () => {
    const response = await PATCH(request("", { ...settings, version: 2 }));
    expect(response.status).toBe(409);
    expect(mocks.update).not.toHaveBeenCalled();
  });
});
