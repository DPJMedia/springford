import type Stripe from "stripe";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  assertRecapMode,
  getRecapBillingMode,
  recapBillingConfigured,
  recapStripeKey,
} from "../lib/meeting-recaps/billing-config";
import {
  paidRecapThrough,
  recapEventSubscription,
  recapSubscriptionOwner,
  validRecapPrice,
} from "../lib/meeting-recaps/billing-state";

const reader = "10000000-0000-4000-8000-000000000012";
const periodEnd = 1_800_000_000;
function price(patch: Record<string, unknown> = {}) {
  return {
    id: "price_recaps", currency: "usd", livemode: false, type: "recurring", unit_amount: 499,
    recurring: { interval: "month", interval_count: 1 }, metadata: { purpose: "meeting_recaps" }, ...patch,
  } as unknown as Stripe.Price;
}
function subscription(patch: Record<string, unknown> = {}) {
  return {
    id: "sub_recaps", customer: "cus_reader", livemode: false, status: "active",
    metadata: { purpose: "meeting_recaps", supabase_user_id: reader },
    items: { data: [{ id: "si_recaps", price: price(), quantity: 1, current_period_end: periodEnd }] },
    ...patch,
  } as unknown as Stripe.Subscription;
}
function invoice(patch: Record<string, unknown> = {}, linePatch: Record<string, unknown> = {}) {
  return {
    id: "in_recaps", status: "paid", livemode: false, customer: "cus_reader",
    parent: { subscription_details: { subscription: "sub_recaps" } },
    lines: { data: [{ amount: 499, parent: { subscription_item_details: { subscription_item: "si_recaps", proration: false } }, period: { end: periodEnd }, ...linePatch }] },
    ...patch,
  } as unknown as Stripe.Invoice;
}

afterEach(() => vi.unstubAllEnvs());
describe("Meeting Recaps Stripe credentials and mode", () => {
  it("defaults to test mode and never uses the donation credential", () => {
    vi.stubEnv("MEETING_RECAPS_STRIPE_MODE", "");
    vi.stubEnv("MEETING_RECAPS_STRIPE_SECRET_KEY", "");
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_DonationOnly123");
    expect(getRecapBillingMode()).toBe("test");
    expect(recapBillingConfigured()).toBe(false);
    expect(() => recapStripeKey()).toThrow(/test billing is not configured/);
  });
  it.each(["sk_test_Example123", "rk_test_Example123"])("accepts dedicated test credential %s", (key) => {
    vi.stubEnv("MEETING_RECAPS_STRIPE_MODE", "test");
    vi.stubEnv("MEETING_RECAPS_STRIPE_SECRET_KEY", key);
    expect(recapStripeKey()).toBe(key);
    expect(recapBillingConfigured()).toBe(true);
    expect(() => assertRecapMode(false)).not.toThrow();
    expect(() => assertRecapMode(true)).toThrow(/mode/);
  });
  it("rejects live credentials while configured for testing", () => {
    vi.stubEnv("MEETING_RECAPS_STRIPE_MODE", "test");
    vi.stubEnv("MEETING_RECAPS_STRIPE_SECRET_KEY", "sk_live_Example123");
    expect(recapBillingConfigured()).toBe(false);
    expect(() => recapStripeKey()).toThrow();
  });
  it("rejects malformed and unknown modes", () => {
    vi.stubEnv("MEETING_RECAPS_STRIPE_MODE", "sandbox-typo");
    expect(() => getRecapBillingMode()).toThrow(/Invalid/);
    vi.stubEnv("MEETING_RECAPS_STRIPE_MODE", "live");
    vi.stubEnv("MEETING_RECAPS_STRIPE_SECRET_KEY", "sk_test_Example123");
    expect(() => recapStripeKey()).toThrow();
  });
});

describe("Meeting Recaps ownership and plan checks", () => {
  it("requires a valid account identity and the dedicated billing purpose", () => {
    expect(recapSubscriptionOwner(subscription())).toBe(reader);
    expect(recapSubscriptionOwner(subscription({ metadata: { purpose: "donation", supabase_user_id: reader } }))).toBeNull();
    expect(recapSubscriptionOwner(subscription({ metadata: { purpose: "meeting_recaps", supabase_user_id: "not-an-account" } }))).toBeNull();
    expect(recapSubscriptionOwner(subscription({ metadata: {} }))).toBeNull();
  });
  it("accepts only the expected monthly USD recap price and billing mode", () => {
    expect(validRecapPrice(price(), false, 499)).toBe(true);
    for (const invalid of [
      price({ livemode: true }), price({ currency: "eur" }), price({ type: "one_time", recurring: null }),
      price({ recurring: { interval: "year", interval_count: 1 } }), price({ recurring: { interval: "month", interval_count: 3 } }),
      price({ unit_amount: null }), price({ unit_amount: 99 }), price({ metadata: { purpose: "support" } }),
    ]) expect(validRecapPrice(invalid, false, 499)).toBe(false);
    expect(validRecapPrice(price(), false, 699)).toBe(false);
    // Previously purchased recap prices remain valid for subscribers after the public offer changes.
    expect(validRecapPrice(price(), false)).toBe(true);
  });
});

describe("verified paid recap service periods", () => {
  it("does not grant access from active or trialing status without a paid invoice", () => {
    expect(paidRecapThrough(subscription(), [])).toBeNull();
    expect(paidRecapThrough(subscription({ status: "trialing" }), [invoice({ status: "open" })])).toBeNull();
    for (const status of ["draft", "open", "uncollectible", "void"]) {
      expect(paidRecapThrough(subscription(), [invoice({ status })])).toBeNull();
    }
  });
  it("requires invoice ownership, item identity and the same billing environment", () => {
    for (const invalid of [
      invoice({ customer: "cus_other" }), invoice({ livemode: true }),
      invoice({ parent: { subscription_details: { subscription: "sub_other" } } }),
      invoice({}, { parent: { subscription_item_details: { subscription_item: "si_other", proration: false } } }),
      invoice({}, { parent: { subscription_item_details: { subscription_item: "si_recaps", proration: true } } }),
      invoice({}, { amount: -499 }),
    ]) expect(paidRecapThrough(subscription(), [invalid])).toBeNull();
  });
  it("uses the latest paid normal service period and caps it at Stripe’s current period", () => {
    const earlier = invoice({}, { period: { end: periodEnd - 86400 } });
    const future = invoice({}, { period: { end: periodEnd + 86400 } });
    expect(paidRecapThrough(subscription(), [earlier])).toBe(new Date((periodEnd - 86400) * 1000).toISOString());
    expect(paidRecapThrough(subscription(), [earlier, invoice(), future])).toBe(new Date(periodEnd * 1000).toISOString());
  });
  it("accepts expanded Stripe identity fields without mixing accounts", () => {
    const sub = subscription({ customer: { id: "cus_reader" } });
    const paid = invoice({ customer: { id: "cus_reader" }, parent: { subscription_details: { subscription: { id: "sub_recaps" } } } });
    expect(paidRecapThrough(sub, [paid])).toBe(new Date(periodEnd * 1000).toISOString());
  });
  it("rejects an ambiguous multi-item subscription", () => {
    const sub = subscription();
    const ambiguous = subscription({ items: { data: [...sub.items.data, { ...sub.items.data[0], id: "si_second" }] } });
    expect(paidRecapThrough(ambiguous, [invoice()])).toBeNull();
    expect(paidRecapThrough(subscription({ items: { data: [] } }), [invoice()])).toBeNull();
  });
});

describe("lifecycle event subscription identity", () => {
  function event(object: unknown) { return { data: { object } } as Stripe.Event; }
  it("extracts only the subscription attached to the verified Stripe object", () => {
    expect(recapEventSubscription(event({ object: "subscription", id: "sub_recaps" }))).toBe("sub_recaps");
    expect(recapEventSubscription(event({ object: "checkout.session", subscription: { id: "sub_recaps" } }))).toBe("sub_recaps");
    expect(recapEventSubscription(event({ object: "invoice", parent: { subscription_details: { subscription: "sub_recaps" } } }))).toBe("sub_recaps");
    expect(recapEventSubscription(event({ object: "invoice", parent: null }))).toBeNull();
    expect(recapEventSubscription(event({ object: "customer", id: "cus_reader" }))).toBeNull();
  });
});
