import type Stripe from "stripe";
import type { User } from "@supabase/supabase-js";
import type { TenantRow } from "../lib/types/database";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  settings: vi.fn(), local: vi.fn(), rpc: vi.fn(), from: vi.fn(), row: vi.fn(), upsert: vi.fn(),
  priceRetrieve: vi.fn(), priceList: vi.fn(), priceCreate: vi.fn(), productRetrieve: vi.fn(), productCreate: vi.fn(),
  customerCreate: vi.fn(), customerRetrieve: vi.fn(), subscriptionList: vi.fn(), subscriptionRetrieve: vi.fn(),
  sessionList: vi.fn(), sessionRetrieve: vi.fn(), sessionCreate: vi.fn(), sessionExpire: vi.fn(),
  invoiceList: vi.fn(), invoiceLines: vi.fn(), portalConfigurationList: vi.fn(), portalConfigurationCreate: vi.fn(), portalCreate: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("stripe", () => ({ default: class {
  prices = { retrieve: mocks.priceRetrieve, list: mocks.priceList, create: mocks.priceCreate };
  products = { retrieve: mocks.productRetrieve, create: mocks.productCreate };
  customers = { create: mocks.customerCreate, retrieve: mocks.customerRetrieve };
  subscriptions = { list: mocks.subscriptionList, retrieve: mocks.subscriptionRetrieve };
  checkout = { sessions: { list: mocks.sessionList, retrieve: mocks.sessionRetrieve, create: mocks.sessionCreate, expire: mocks.sessionExpire } };
  invoices = { list: mocks.invoiceList, listLineItems: mocks.invoiceLines };
  billingPortal = { configurations: { list: mocks.portalConfigurationList, create: mocks.portalConfigurationCreate }, sessions: { create: mocks.portalCreate } };
} }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc: mocks.rpc, from: mocks.from }) }));
vi.mock("@/lib/meeting-recaps/server", () => ({ recapSettings: mocks.settings, validLocalRequest: mocks.local }));
import { recapAccountStatus, startRecapCheckout, startRecapPortal, syncRecapSubscription } from "../lib/meeting-recaps/billing";

const uid = "10000000-0000-4000-8000-000000000012";
const other = "10000000-0000-4000-8000-000000000013";
const tenant = { id: "10000000-0000-4000-8000-000000000001", slug: "spring-ford", domain: "springford.press" } as TenantRow;
const user = { id: uid, email: "reader@local.press" } as User;
const attempt = "10000000-0000-4000-8000-000000000501";
const nextAttempt = "10000000-0000-4000-8000-000000000502";
const end = Math.floor(Date.now() / 1000) + 86400;
const cfg = {
  id: "network", monthly_price_cents: 499, free_recaps: 1, report_email: "news@dpjmedia.com",
  disclaimer: "Prepared with AI assistance, reviewed by our editors, and not official meeting minutes.",
  enabled: true, articles_free: true, version: 1, billing_livemode: false,
  stripe_product_id: "prod_recaps", stripe_price_id: "price_recaps",
};
const plan = {
  id: "price_recaps", active: true, product: "prod_recaps", currency: "usd", livemode: false,
  type: "recurring", unit_amount: 499, recurring: { interval: "month", interval_count: 1 }, metadata: { purpose: "meeting_recaps" },
};
function sub(patch: Record<string, unknown> = {}) {
  return {
    id: "sub_recaps", customer: "cus_reader", livemode: false, status: "active", created: 1,
    cancel_at_period_end: false, canceled_at: null,
    metadata: { purpose: "meeting_recaps", supabase_user_id: uid, tenant_id: tenant.id },
    items: { data: [{ id: "si_recaps", quantity: 1, price: plan, current_period_end: end }] },
    ...patch,
  } as unknown as Stripe.Subscription;
}
function session(patch: Record<string, unknown> = {}) {
  return {
    id: "cs_test_abcdefgh12345678", status: "open", livemode: false, customer: "cus_reader", client_reference_id: uid,
    metadata: { purpose: "meeting_recaps", supabase_user_id: uid, tenant_id: tenant.id, checkout_attempt: attempt },
    url: "https://checkout.stripe.com/c/pay/verified", expires_at: end, created: 1, subscription: null, payment_status: "unpaid",
    ...patch,
  } as unknown as Stripe.Checkout.Session;
}
function lease(patch: Record<string, unknown> = {}) {
  return { attempt_id: attempt, price_id: "price_recaps", session_id: null, url: null, expires_at: null,
    claimed: true, attempt_created_at: new Date().toISOString(), ...patch };
}
const request = () => new Request("https://www.springford.press/api/meeting-recaps/checkout", { method: "POST" });
function calls(name: string) { return mocks.rpc.mock.calls.filter(([method]) => method === name).map(([, value]) => value as Record<string, unknown>); }

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("MEETING_RECAPS_STRIPE_MODE", "test");
  vi.stubEnv("MEETING_RECAPS_STRIPE_SECRET_KEY", "sk_test_UnitTestOnly123");
  vi.stubEnv("MEETING_RECAPS_PREVIEW_ORIGINS", "");
  mocks.settings.mockResolvedValue(cfg);
  mocks.local.mockReturnValue(false);
  mocks.priceRetrieve.mockResolvedValue(plan);
  mocks.customerRetrieve.mockResolvedValue({ id: "cus_reader", livemode: false, metadata: { purpose: "meeting_recaps", supabase_user_id: uid } });
  mocks.customerCreate.mockResolvedValue({ id: "cus_reader", livemode: false });
  mocks.subscriptionList.mockResolvedValue({ data: [], has_more: false });
  mocks.subscriptionRetrieve.mockResolvedValue(sub());
  mocks.sessionList.mockResolvedValue({ data: [], has_more: false });
  mocks.sessionRetrieve.mockResolvedValue(session());
  mocks.sessionCreate.mockResolvedValue(session());
  mocks.sessionExpire.mockImplementation(async () => session({ status: "expired" }));
  mocks.invoiceList.mockResolvedValue({ data: [{
    id: "in_recaps", status: "paid", customer: "cus_reader", livemode: false,
    parent: { subscription_details: { subscription: "sub_recaps" } },
    lines: { has_more: false, data: [{ amount: 499, parent: { subscription_item_details: { subscription_item: "si_recaps", proration: false } }, period: { end } }] },
  }] });
  mocks.row.mockImplementation(async (table: string) => ({ data: table === "meeting_recap_customers" ? { stripe_customer_id: "cus_reader" } : null, error: null }));
  mocks.upsert.mockResolvedValue({ error: null });
  mocks.from.mockImplementation((table: string) => {
    const filters: Record<string, unknown> = {};
    const query = {
      select: () => query,
      eq: (name: string, value: unknown) => { filters[name] = value; return query; },
      maybeSingle: () => mocks.row(table, filters),
      upsert: (data: unknown, options: unknown) => mocks.upsert(table, data, options),
    };
    return query;
  });
  mocks.rpc.mockImplementation(async (name: string) => ({
    data: name === "claim_meeting_recap_checkout" ? lease() : name === "apply_meeting_recap_subscription" ? { applied: true } : true,
    error: null,
  }));
  mocks.portalConfigurationList.mockResolvedValue({ data: [{ id: "bpc_recaps", metadata: { purpose: "meeting_recaps" } }] });
  mocks.portalCreate.mockResolvedValue({ url: "https://billing.stripe.com/p/session/test" });
});
afterEach(() => vi.unstubAllEnvs());

describe("recap checkout orchestration", () => {
  it("creates checkout from the verified server price and authenticated user identity", async () => {
    const result = await startRecapCheckout(request(), tenant, user);
    expect(result.url).toBe("https://checkout.stripe.com/c/pay/verified");
    expect(mocks.priceRetrieve).toHaveBeenCalledWith("price_recaps");
    expect(mocks.sessionCreate).toHaveBeenCalledWith(expect.objectContaining({
      mode: "subscription", customer: "cus_reader", client_reference_id: uid,
      line_items: [{ price: "price_recaps", quantity: 1 }],
      success_url: "https://www.springford.press/meeting-recaps/success?session_id={CHECKOUT_SESSION_ID}",
      cancel_url: "https://www.springford.press/meeting-recaps/subscribe?checkout=canceled",
      metadata: { purpose: "meeting_recaps", supabase_user_id: uid, tenant_id: tenant.id, checkout_attempt: attempt },
      subscription_data: { metadata: { purpose: "meeting_recaps", supabase_user_id: uid, tenant_id: tenant.id } },
    }), { idempotencyKey: `press-recaps-checkout-${attempt}` });
    expect(calls("complete_meeting_recap_checkout")[0]).toMatchObject({ p_user: uid, p_attempt: attempt, p_session: "cs_test_abcdefgh12345678", p_livemode: false });
  });
  it("supports Phoenixville's actual production tenant slug and canonical origin", async () => {
    const publication = { ...tenant, slug: "phoenixville-press", domain: "phoenixville.press" };
    expect(await startRecapCheckout(new Request("https://www.phoenixville.press/api/meeting-recaps/checkout"), publication, user)).toEqual({ url: session().url });
    expect(mocks.sessionCreate.mock.calls[0][0].success_url).toBe("https://www.phoenixville.press/meeting-recaps/success?session_id={CHECKOUT_SESSION_ID}");
  });
  it("rejects an unverified price or paused offer before creating any payment", async () => {
    mocks.priceRetrieve.mockResolvedValue({ ...plan, unit_amount: 999 });
    await expect(startRecapCheckout(request(), tenant, user)).rejects.toThrow(/price/);
    expect(mocks.sessionCreate).not.toHaveBeenCalled();
    mocks.settings.mockResolvedValue({ ...cfg, enabled: false });
    await expect(startRecapCheckout(request(), tenant, user)).rejects.toMatchObject({ status: 409 });
    expect(mocks.customerCreate).not.toHaveBeenCalled();
  });
  it("verifies an open saved session with Stripe instead of trusting its cached URL", async () => {
    mocks.rpc.mockImplementation(async (name: string) => ({ data: name === "claim_meeting_recap_checkout" ? lease({ claimed: false, session_id: session().id, url: "https://cached.invalid/obsolete", expires_at: new Date(end * 1000).toISOString() }) : true, error: null }));
    const result = await startRecapCheckout(request(), tenant, user);
    expect(mocks.sessionRetrieve).toHaveBeenCalledWith(session().id);
    expect(result.url).toBe(session().url);
    expect(mocks.sessionCreate).not.toHaveBeenCalled();
  });
  it("does not reuse a saved checkout belonging to another account", async () => {
    mocks.rpc.mockImplementation(async (name: string) => ({ data: name === "claim_meeting_recap_checkout" ? lease({ claimed: false, session_id: session().id }) : true, error: null }));
    mocks.sessionRetrieve.mockResolvedValue(session({ metadata: { purpose: "meeting_recaps", supabase_user_id: other } }));
    await expect(startRecapCheckout(request(), tenant, user)).rejects.toMatchObject({ status: 403 });
    expect(mocks.sessionCreate).not.toHaveBeenCalled();
  });
  it("persists a recovered expired session and claims a fresh attempt", async () => {
    let claims = 0;
    mocks.rpc.mockImplementation(async (name: string) => ({ data: name === "claim_meeting_recap_checkout" ? lease({ attempt_id: ++claims === 1 ? attempt : nextAttempt }) : true, error: null }));
    mocks.sessionList.mockResolvedValueOnce({ data: [session({ status: "expired" })] }).mockResolvedValueOnce({ data: [] });
    await startRecapCheckout(request(), tenant, user);
    expect(claims).toBe(2);
    const terminal = calls("complete_meeting_recap_checkout")[0];
    expect(terminal).toMatchObject({ p_attempt: attempt, p_session: session().id });
    expect(Date.parse(String(terminal.p_expires_at))).toBeLessThan(Date.now());
    expect(mocks.sessionCreate).toHaveBeenCalledTimes(1);
    expect(mocks.sessionCreate.mock.calls[0][1]).toEqual({ idempotencyKey: `press-recaps-checkout-${nextAttempt}` });
  });
  it("expires an old higher-price session before opening checkout at the new offer", async () => {
    let claims = 0;
    mocks.rpc.mockImplementation(async (name: string) => ({ data: name === "claim_meeting_recap_checkout"
      ? ++claims === 1 ? lease({ price_id: "price_old_high", claimed: false, session_id: session().id }) : lease({ attempt_id: nextAttempt }) : true, error: null }));
    await startRecapCheckout(request(), tenant, user);
    expect(mocks.sessionExpire).toHaveBeenCalledWith(session().id, {}, { idempotencyKey: `press-recaps-expire-${attempt}` });
    expect(calls("complete_meeting_recap_checkout")[0]).toMatchObject({ p_attempt: attempt });
    expect(mocks.sessionCreate.mock.calls[0][0].line_items).toEqual([{ price: "price_recaps", quantity: 1 }]);
    expect(mocks.sessionCreate.mock.calls[0][1]).toEqual({ idempotencyKey: `press-recaps-checkout-${nextAttempt}` });
  });
  it("rotates a completed checkout once its subscription has conclusively ended", async () => {
    let claims = 0;
    mocks.rpc.mockImplementation(async (name: string) => ({ data: name === "claim_meeting_recap_checkout"
      ? ++claims === 1 ? lease({ claimed: false, session_id: session().id }) : lease({ attempt_id: nextAttempt }) : true, error: null }));
    mocks.sessionRetrieve.mockResolvedValue(session({ status: "complete", payment_status: "paid", subscription: "sub_recaps" }));
    mocks.subscriptionRetrieve.mockResolvedValue(sub({ status: "canceled" }));
    await startRecapCheckout(request(), tenant, user);
    expect(claims).toBe(2);
    expect(calls("complete_meeting_recap_checkout")[0]).toMatchObject({ p_attempt: attempt });
    expect(mocks.sessionCreate.mock.calls[0][1]).toEqual({ idempotencyKey: `press-recaps-checkout-${nextAttempt}` });
  });
  it("resumes an incomplete subscription’s open Stripe checkout instead of creating a duplicate", async () => {
    mocks.subscriptionList.mockResolvedValue({ data: [sub({ status: "incomplete" })], has_more: false });
    mocks.subscriptionRetrieve.mockResolvedValue(sub({ status: "incomplete" }));
    mocks.sessionList.mockResolvedValue({ data: [session({ subscription: "sub_recaps" })] });
    expect(await startRecapCheckout(request(), tenant, user)).toEqual({ url: session().url });
    expect(mocks.sessionCreate).not.toHaveBeenCalled();
    expect(calls("claim_meeting_recap_checkout")).toHaveLength(0);
  });
  it("rejects unconfigured origins and unrelated publications before contacting Stripe", async () => {
    await expect(startRecapCheckout(new Request("https://evil.test/api/checkout"), tenant, user)).rejects.toMatchObject({ status: 403 });
    await expect(startRecapCheckout(request(), { ...tenant, slug: "pottstown" }, user)).rejects.toMatchObject({ status: 404 });
    expect(mocks.priceRetrieve).not.toHaveBeenCalled();
    expect(mocks.sessionCreate).not.toHaveBeenCalled();
  });
  it("blocks a second subscription and repairs the existing entitlement first", async () => {
    mocks.subscriptionList.mockResolvedValue({ data: [sub()], has_more: false });
    expect(await startRecapCheckout(request(), tenant, user)).toEqual({ url: "/meeting-recaps/account" });
    expect(calls("apply_meeting_recap_subscription")).toHaveLength(1);
    expect(calls("claim_meeting_recap_checkout")).toHaveLength(0);
    expect(mocks.sessionCreate).not.toHaveBeenCalled();
  });
  it("fails closed on an unknown old creation outcome or a live lease", async () => {
    mocks.rpc.mockImplementation(async (name: string) => ({ data: name === "claim_meeting_recap_checkout" ? lease({ claimed: false }) : true, error: null }));
    await expect(startRecapCheckout(request(), tenant, user)).rejects.toMatchObject({ status: 409 });
    mocks.rpc.mockImplementation(async (name: string) => ({ data: name === "claim_meeting_recap_checkout" ? lease({ attempt_created_at: new Date(Date.now() - 24 * 3600000).toISOString() }) : true, error: null }));
    await expect(startRecapCheckout(request(), tenant, user)).rejects.toThrow(/needs review/);
    expect(mocks.sessionCreate).not.toHaveBeenCalled();
  });
});

describe("authoritative recap subscription synchronization", () => {
  it("claims a per-account lease, retrieves again, and applies/releases that exact lease", async () => {
    await syncRecapSubscription("sub_recaps", { id: "evt_paid", created: 123 }, uid);
    expect(mocks.subscriptionRetrieve).toHaveBeenCalledTimes(2);
    const claim = calls("claim_meeting_recap_sync")[0];
    expect(claim).toMatchObject({ p_user: uid, p_livemode: false });
    expect(claim.p_attempt).toMatch(/^[0-9a-f-]{36}$/);
    expect(calls("apply_meeting_recap_subscription")[0]).toMatchObject({
      p_event_id: "evt_paid", p_event_created: 123, p_user: uid, p_subscription: "sub_recaps", p_customer: "cus_reader",
      p_status: "active", p_paid_through: new Date(end * 1000).toISOString(), p_sync_attempt: claim.p_attempt,
    });
    expect(calls("release_meeting_recap_sync")[0]).toEqual(claim);
    const claimedAt = mocks.rpc.mock.invocationCallOrder[mocks.rpc.mock.calls.findIndex(([method]) => method === "claim_meeting_recap_sync")];
    const appliedAt = mocks.rpc.mock.invocationCallOrder[mocks.rpc.mock.calls.findIndex(([method]) => method === "apply_meeting_recap_subscription")];
    expect(mocks.subscriptionRetrieve.mock.invocationCallOrder[1]).toBeGreaterThan(claimedAt);
    expect(appliedAt).toBeGreaterThan(mocks.subscriptionRetrieve.mock.invocationCallOrder[1]);
  });
  it("applies a cancellation retrieved under the lease even for a delayed source event", async () => {
    mocks.subscriptionRetrieve.mockResolvedValueOnce(sub()).mockResolvedValueOnce(sub({ status: "canceled", canceled_at: 100 }));
    await syncRecapSubscription("sub_recaps", { id: "evt_delayed_cancellation", created: 1 }, uid);
    expect(calls("apply_meeting_recap_subscription")[0]).toMatchObject({ p_status: "canceled", p_paid_through: null, p_sync_attempt: calls("claim_meeting_recap_sync")[0].p_attempt });
    expect(mocks.invoiceList).not.toHaveBeenCalled();
  });
  it("rejects a mismatched customer mapping before applying access", async () => {
    mocks.row.mockResolvedValue({ data: { stripe_customer_id: "cus_other" }, error: null });
    await expect(syncRecapSubscription("sub_recaps", { id: "evt_wrong_customer", created: 123 }, uid)).rejects.toMatchObject({ status: 403 });
    expect(calls("apply_meeting_recap_subscription")).toHaveLength(0);
    expect(calls("release_meeting_recap_sync")).toHaveLength(1);
  });
  it("fails ownership changes before an entitlement write and still releases the lease", async () => {
    mocks.subscriptionRetrieve.mockResolvedValueOnce(sub()).mockResolvedValueOnce(sub({ metadata: { purpose: "meeting_recaps", supabase_user_id: other } }));
    await expect(syncRecapSubscription("sub_recaps", { id: "evt_owner_changed", created: 123 }, uid)).rejects.toMatchObject({ status: 403 });
    expect(calls("apply_meeting_recap_subscription")).toHaveLength(0);
    expect(calls("release_meeting_recap_sync")).toHaveLength(1);
  });
  it("rejects a mismatched signed-in owner before claiming another account’s sync lease", async () => {
    await expect(syncRecapSubscription("sub_recaps", { id: "evt_wrong_user", created: 123 }, other)).rejects.toMatchObject({ status: 403 });
    expect(calls("claim_meeting_recap_sync")).toHaveLength(0);
    expect(calls("apply_meeting_recap_subscription")).toHaveLength(0);
  });
  it("does not grant an unpaid active period or an unpaid trial", async () => {
    mocks.invoiceList.mockResolvedValue({ data: [] });
    await syncRecapSubscription("sub_recaps", { id: "evt_unpaid", created: 123 }, uid);
    expect(calls("apply_meeting_recap_subscription")[0]).toMatchObject({ p_status: "active", p_paid_through: null });
    mocks.subscriptionRetrieve.mockResolvedValue(sub({ status: "trialing" }));
    await syncRecapSubscription("sub_recaps", { id: "evt_trial", created: 124 }, uid);
    expect(calls("apply_meeting_recap_subscription")[1]).toMatchObject({ p_status: "incomplete", p_paid_through: null });
  });
  it("releases a claimed lease when Stripe or database synchronization fails", async () => {
    mocks.subscriptionRetrieve.mockResolvedValueOnce(sub()).mockRejectedValueOnce(new Error("Stripe timeout"));
    await expect(syncRecapSubscription("sub_recaps", { id: "evt_error", created: 123 }, uid)).rejects.toThrow(/timeout/);
    expect(calls("release_meeting_recap_sync")).toHaveLength(1);
    expect(calls("apply_meeting_recap_subscription")).toHaveLength(0);
  });
  it("does not apply while another sync owns the account lease", async () => {
    mocks.rpc.mockResolvedValue({ data: false, error: null });
    await expect(syncRecapSubscription("sub_recaps", { id: "evt_busy", created: 123 }, uid)).rejects.toMatchObject({ status: 409 });
    expect(mocks.subscriptionRetrieve).toHaveBeenCalledTimes(1);
    expect(calls("apply_meeting_recap_subscription")).toHaveLength(0);
  });
});

describe("account checkout confirmation and billing ownership", () => {
  it("rejects another reader’s checkout even if it is paid", async () => {
    mocks.sessionRetrieve.mockResolvedValue(session({ status: "complete", payment_status: "paid", subscription: "sub_recaps", metadata: { purpose: "meeting_recaps", supabase_user_id: other } }));
    await expect(recapAccountStatus(user, session().id)).rejects.toMatchObject({ status: 403 });
    expect(calls("apply_meeting_recap_subscription")).toHaveLength(0);
  });
  it("never upgrades from an unpaid complete checkout redirect", async () => {
    mocks.sessionRetrieve.mockResolvedValue(session({ status: "complete", payment_status: "unpaid", subscription: "sub_recaps" }));
    const result = await recapAccountStatus(user, session().id);
    expect(result).toMatchObject({ pending: true, subscription: null, billingMode: "test" });
    expect(calls("apply_meeting_recap_subscription")).toHaveLength(0);
  });
  it("reconciles a paid owned session before returning the subscription", async () => {
    mocks.sessionRetrieve.mockResolvedValue(session({ status: "complete", payment_status: "paid", subscription: "sub_recaps" }));
    await recapAccountStatus(user, session().id);
    expect(calls("apply_meeting_recap_subscription")[0]).toMatchObject({ p_event_id: expect.stringContaining(`checkout-confirm:${session().id}`), p_user: uid });
  });
  it("uses a fresh local entitlement without repeatedly querying Stripe", async () => {
    const row = { status: "active", stripe_subscription_id: "sub_recaps", updated_at: new Date().toISOString(), paid_through: new Date(end * 1000).toISOString() };
    mocks.row.mockResolvedValue({ data: row, error: null });
    const result = await recapAccountStatus(user);
    expect(result.subscription).toBe(row);
    expect(mocks.subscriptionRetrieve).not.toHaveBeenCalled();
  });
  it("creates the portal for the verified customer and current publication only", async () => {
    expect(await startRecapPortal(request(), tenant, user)).toEqual({ url: "https://billing.stripe.com/p/session/test" });
    expect(mocks.portalCreate).toHaveBeenCalledWith({ customer: "cus_reader", configuration: "bpc_recaps", return_url: "https://www.springford.press/meeting-recaps/account" });
    mocks.customerRetrieve.mockResolvedValue({ id: "cus_reader", metadata: { purpose: "meeting_recaps", supabase_user_id: other } });
    await expect(startRecapPortal(request(), tenant, user)).rejects.toMatchObject({ status: 403 });
    expect(mocks.portalCreate).toHaveBeenCalledTimes(1);
  });
});
