import type Stripe from "stripe";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({
  constructEvent: vi.fn(),
  sync: vi.fn(),
  database: vi.fn(),
}));
vi.mock("stripe", () => ({
  default: class {
    webhooks = { constructEvent: mock.constructEvent };
  },
}));
vi.mock("@/lib/meeting-recaps/billing", () => ({ syncRecapSubscription: mock.sync }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mock.database }));
import { POST } from "../app/api/webhooks/meeting-recaps/route";

const created = 1792180800;
const metadata = { purpose: "meeting_recaps", supabase_user_id: "10000000-0000-4000-8000-000000000012" };
function event(type = "customer.subscription.updated", object: Record<string, unknown> = {
  object: "subscription", id: "sub_recaps", metadata,
}, livemode = false) {
  return { id: "evt_recaps", type, livemode, created, data: { object } } as unknown as Stripe.Event;
}
function request(body = '{\n  "signed": "body"\n}', signature: string | null = "test-signature") {
  return new Request("https://www.springford.press/api/webhooks/meeting-recaps", {
    method: "POST",
    headers: signature ? { "stripe-signature": signature } : {},
    body,
  });
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("MEETING_RECAPS_STRIPE_MODE", "test");
  vi.stubEnv("MEETING_RECAPS_STRIPE_SECRET_KEY", "sk_test_RecapsTestOnlyKey");
  vi.stubEnv("MEETING_RECAPS_STRIPE_WEBHOOK_SECRET", "whsec_recaps_test_only");
  vi.stubEnv("NEXT_PUBLIC_MEETING_RECAPS_ENABLED", "1");
  mock.constructEvent.mockReturnValue(event());
  mock.sync.mockResolvedValue({ updated: true });
  mock.database.mockImplementation(() => { throw new Error("Database must only be used inside verified synchronization"); });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

describe("Meeting Recaps signed webhooks", () => {
  it("verifies the exact raw body and signature before subscription synchronization or database access", async () => {
    const raw = '{\n  "id": "evt_recaps", "spacing": true\n}\n';
    mock.constructEvent.mockImplementation((body, signature, secret) => {
      expect(body).toBe(raw);
      expect(signature).toBe("raw-signature");
      expect(secret).toBe("whsec_recaps_test_only");
      expect(mock.database).not.toHaveBeenCalled();
      expect(mock.sync).not.toHaveBeenCalled();
      return event();
    });
    expect((await POST(request(raw, "raw-signature"))).status).toBe(200);
    expect(mock.sync).toHaveBeenCalledWith("sub_recaps", { id: "evt_recaps", created });
    expect(mock.database).not.toHaveBeenCalled();
  });

  it("rejects missing or invalid signatures without reading or changing subscription data", async () => {
    expect((await POST(request("{}", null))).status).toBe(400);
    expect(mock.constructEvent).not.toHaveBeenCalled();
    mock.constructEvent.mockImplementation(() => { throw new Error("Signature mismatch"); });
    expect((await POST(request())).status).toBe(400);
    expect(mock.sync).not.toHaveBeenCalled();
    expect(mock.database).not.toHaveBeenCalled();
  });

  it("rejects oversized payloads before Stripe parsing", async () => {
    expect((await POST(request("x".repeat(1024 * 1024 + 1)))).status).toBe(413);
    expect(mock.constructEvent).not.toHaveBeenCalled();
    expect(mock.sync).not.toHaveBeenCalled();
  });

  it("acknowledges a valid event from the wrong billing mode without touching entitlements", async () => {
    mock.constructEvent.mockReturnValue(event("customer.subscription.deleted", { object: "subscription", id: "sub_live", metadata }, true));
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ received: true, ignored: "billing_mode" });
    expect(mock.sync).not.toHaveBeenCalled();
    expect(mock.database).not.toHaveBeenCalled();
  });

  it.each([
    ["customer.subscription.deleted", { object: "subscription", id: "sub_support", metadata: { purpose: "support" } }],
    ["checkout.session.completed", { object: "checkout.session", id: "cs_support", subscription: "sub_support", metadata: { plan: "monthly_ongoing" } }],
  ])("ignores unrelated donation event %s", async (type, object) => {
    mock.constructEvent.mockReturnValue(event(type, object));
    expect((await POST(request())).status).toBe(200);
    expect(mock.sync).not.toHaveBeenCalled();
    expect(mock.database).not.toHaveBeenCalled();
  });

  it.each([
    "customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted",
    "customer.subscription.paused", "customer.subscription.resumed",
  ])("refreshes authoritative subscription state for %s", async (type) => {
    mock.constructEvent.mockReturnValue(event(type));
    expect((await POST(request())).status).toBe(200);
    expect(mock.sync).toHaveBeenCalledWith("sub_recaps", { id: "evt_recaps", created });
  });

  it.each([
    ["checkout.session.completed", "sub_recaps"],
    ["checkout.session.async_payment_succeeded", { id: "sub_recaps" }],
  ])("extracts subscription IDs from %s", async (type, subscription) => {
    mock.constructEvent.mockReturnValue(event(type, { object: "checkout.session", id: "cs_recaps", subscription, metadata }));
    expect((await POST(request())).status).toBe(200);
    expect(mock.sync).toHaveBeenCalledWith("sub_recaps", { id: "evt_recaps", created });
  });

  it.each([
    "invoice.paid", "invoice.payment_failed", "invoice.payment_action_required",
    "invoice.marked_uncollectible", "invoice.voided",
  ])("extracts the invoice parent subscription for %s", async (type) => {
    mock.constructEvent.mockReturnValue(event(type, {
      object: "invoice", id: "in_recaps",
      parent: { type: "subscription_details", subscription_details: { subscription: "sub_recaps" } },
    }));
    expect((await POST(request())).status).toBe(200);
    expect(mock.sync).toHaveBeenCalledWith("sub_recaps", { id: "evt_recaps", created });
  });

  it("accepts an expanded invoice parent subscription and ignores invoices without subscriptions", async () => {
    mock.constructEvent.mockReturnValue(event("invoice.paid", {
      object: "invoice", id: "in_recaps", parent: { subscription_details: { subscription: { id: "sub_recaps" } } },
    }));
    expect((await POST(request())).status).toBe(200);
    expect(mock.sync).toHaveBeenCalledWith("sub_recaps", { id: "evt_recaps", created });
    mock.sync.mockClear();
    mock.constructEvent.mockReturnValue(event("invoice.paid", { object: "invoice", id: "in_one_off", parent: null }));
    expect((await POST(request())).status).toBe(200);
    expect(mock.sync).not.toHaveBeenCalled();
  });

  it("ignores unhandled events even when they contain a recap subscription", async () => {
    mock.constructEvent.mockReturnValue(event("unhandled.event"));
    expect((await POST(request())).status).toBe(200);
    expect(mock.sync).not.toHaveBeenCalled();
  });

  it("requests Stripe retry after synchronization failure", async () => {
    mock.sync.mockRejectedValue(new Error("Database unavailable"));
    const response = await POST(request());
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "Please retry webhook delivery." });
  });

  it("returns retryable configuration errors when the signing secret or matching API key is missing", async () => {
    vi.stubEnv("MEETING_RECAPS_STRIPE_WEBHOOK_SECRET", "");
    expect((await POST(request())).status).toBe(503);
    expect(mock.constructEvent).not.toHaveBeenCalled();
    vi.stubEnv("MEETING_RECAPS_STRIPE_WEBHOOK_SECRET", "whsec_recaps_test_only");
    vi.stubEnv("MEETING_RECAPS_STRIPE_SECRET_KEY", "");
    expect((await POST(request())).status).toBe(503);
    expect(mock.constructEvent).not.toHaveBeenCalled();
    expect(mock.sync).not.toHaveBeenCalled();
  });

  it("continues processing renewals and cancellations while the public rollout flag is disabled", async () => {
    vi.stubEnv("NEXT_PUBLIC_MEETING_RECAPS_ENABLED", "0");
    mock.constructEvent.mockReturnValue(event("customer.subscription.deleted"));
    expect((await POST(request())).status).toBe(200);
    expect(mock.sync).toHaveBeenCalledWith("sub_recaps", { id: "evt_recaps", created });
  });
});
