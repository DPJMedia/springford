import "server-only";
import { createHash, randomUUID } from "node:crypto";
import type Stripe from "stripe";
import type { User } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import type { TenantRow } from "@/lib/types/database";
import { validLocalRequest, recapSettings } from "./server";
import { supportsMeetingRecaps, type RecapSettings } from "./shared";
import {
  RECAP_BILLING_PURPOSE, RecapBillingError, recapStripe, assertRecapMode,
  getRecapBillingMode, recapBillingConfigured, isRecapMetadata, stripeId,
} from "./billing-config";
import { paidRecapThrough, recapSubscriptionOwner, UUID, validRecapPrice } from "./billing-state";
export { getRecapBillingMode, recapBillingConfigured, RecapBillingError } from "./billing-config";

const metadata = { purpose: RECAP_BILLING_PURPOSE };
// Production uses phoenixville-press; phoenixville is the isolated demo alias.
const isPublication = (tenant: TenantRow) => supportsMeetingRecaps(tenant.slug);
export function recapReturnOrigin(request: Request, tenant: TenantRow) {
  if (!isPublication(tenant)) throw new RecapBillingError("Meeting Recaps are not available on this publication.", 404);
  const url = new URL(request.url);
  // Only the isolated dev server may send Stripe back to a loopback URL.
  if (validLocalRequest(request)) return url.origin;
  const allowed = new Set([`https://${tenant.domain}`, `https://www.${tenant.domain}`]);
  // Preview domains must be explicitly provisioned; no arbitrary Host/Origin redirects.
  for (const entry of (process.env.MEETING_RECAPS_PREVIEW_ORIGINS || "").split(",")) {
    try { const candidate = new URL(entry.trim()); if (candidate.protocol === "https:") allowed.add(candidate.origin); } catch { /* empty entry */ }
  }
  if (!allowed.has(url.origin)) throw new RecapBillingError("This publication URL is not configured for checkout.", 403);
  return url.origin;
}

type SettingsPatch = Pick<RecapSettings, "monthly_price_cents" | "free_recaps" | "report_email" | "disclaimer"> & { enabled?: boolean };
async function saveSettings(previous: RecapSettings, patch: SettingsPatch, price?: Stripe.Price) {
  const { data, error } = await createAdminClient().rpc("update_meeting_recap_settings", {
    p_expected_version: previous.version,
    p_monthly_price_cents: patch.monthly_price_cents,
    p_free_recaps: patch.free_recaps,
    p_report_email: patch.report_email,
    p_disclaimer: patch.disclaimer,
    p_enabled: patch.enabled ?? previous.enabled,
    p_billing_livemode: getRecapBillingMode() === "live",
    p_stripe_product_id: price ? stripeId(price.product) : null,
    p_stripe_price_id: price?.id || null,
  });
  if (error) throw new RecapBillingError(error.code === "40001" ? "Settings changed in another window. Reload and try again." : "Could not save Meeting Recaps settings.", error.code === "40001" ? 409 : 503);
  return data as RecapSettings;
}

async function createOrFindPrice(cfg: RecapSettings, amount: number) {
  const stripe = recapStripe(), livemode = getRecapBillingMode() === "live";
  let product: Stripe.Product | null = null;
  if (cfg.billing_livemode === livemode && cfg.stripe_product_id) {
    const candidate = await stripe.products.retrieve(cfg.stripe_product_id);
    if (!candidate.deleted && candidate.active && isRecapMetadata(candidate.metadata)) product = candidate;
  }
  if (!product) product = (await stripe.products.list({ active: true, limit: 100 })).data.find(candidate => isRecapMetadata(candidate.metadata)) || null;
  if (!product) product = await stripe.products.create({ name: "Meeting Recaps", description: "Meeting Recaps across Spring-Ford Press and Phoenixville Press", metadata }, { idempotencyKey: `press-recaps-product-v1-${livemode}` });
  if (product.livemode !== livemode) throw new RecapBillingError("Stripe returned a product from the wrong billing mode.");
  const lookupKey = `press-recaps-usd-month-${amount}-v1`;
  const prices = await stripe.prices.list({ lookup_keys: [lookupKey], active: true, limit: 1 });
  const existing = prices.data[0];
  if (existing) {
    if (!validRecapPrice(existing, livemode, amount) || stripeId(existing.product) !== product.id)
      throw new RecapBillingError("The Meeting Recaps price needs administrator review.");
    return existing;
  }
  return stripe.prices.create({ product: product.id, currency: "usd", unit_amount: amount,
    recurring: { interval: "month" }, metadata, lookup_key: lookupKey,
  }, { idempotencyKey: `press-recaps-price-v1-${livemode}-${amount}` });
}
export async function updateRecapPriceConfiguration(previous: RecapSettings, patch: SettingsPatch) {
  const changed = previous.monthly_price_cents !== patch.monthly_price_cents || previous.billing_livemode !== (getRecapBillingMode() === "live");
  const price = changed ? await createOrFindPrice(previous, patch.monthly_price_cents) : undefined;
  return saveSettings(previous, patch, price);
}
async function checkoutPrice(cfg: RecapSettings) {
  assertRecapMode(cfg.billing_livemode);
  if (cfg.stripe_price_id) {
    const price = await recapStripe().prices.retrieve(cfg.stripe_price_id);
    if (!price.active || !validRecapPrice(price, cfg.billing_livemode, cfg.monthly_price_cents))
      throw new RecapBillingError("The Meeting Recaps price needs administrator review.");
    return price;
  }
  const price = await createOrFindPrice(cfg, cfg.monthly_price_cents);
  await saveSettings(cfg, cfg, price);
  return price;
}

async function recapCustomer(user: User) {
  const db = createAdminClient(), livemode = getRecapBillingMode() === "live", stripe = recapStripe();
  const { data, error } = await db.from("meeting_recap_customers").select("stripe_customer_id").eq("user_id", user.id).eq("stripe_livemode", livemode).maybeSingle();
  if (error) throw new RecapBillingError("Could not look up your billing account.");
  if (data) return data.stripe_customer_id as string;
  const customer = await stripe.customers.create({ email: user.email, metadata: { ...metadata, supabase_user_id: user.id } }, { idempotencyKey: `press-recaps-customer-v1-${livemode}-${user.id}` });
  assertRecapMode(customer.livemode);
  const saved = await db.from("meeting_recap_customers").upsert({ user_id: user.id, stripe_livemode: livemode, stripe_customer_id: customer.id }, { onConflict: "user_id,stripe_livemode" });
  if (saved.error) throw new RecapBillingError("Could not save your billing account. Please try again.");
  return customer.id;
}

export async function syncRecapSubscription(subscriptionId: string, source: { id: string; created: number }, expectedUser?: string) {
  const stripe = recapStripe(), db = createAdminClient();
  // Always retrieve current state: webhook deliveries can arrive out of order.
  let subscription = await stripe.subscriptions.retrieve(subscriptionId, { expand: ["latest_invoice"] });
  if (!isRecapMetadata(subscription.metadata)) return { ignored: true };
  assertRecapMode(subscription.livemode);
  const uid = recapSubscriptionOwner(subscription), customerId = stripeId(subscription.customer);
  if (!uid || !customerId || (expectedUser && uid !== expectedUser))
    throw new RecapBillingError("This subscription does not belong to this account.", 403);
  const attempt = randomUUID();
  const lease = await db.rpc("claim_meeting_recap_sync", { p_user: uid, p_livemode: subscription.livemode, p_attempt: attempt });
  if (lease.error || !lease.data) throw new RecapBillingError("Your subscription is being updated. Please try again shortly.", 409);
  try {
    // Serializing retrieval and apply prevents a delayed event or concurrent
    // account refresh from overwriting a newer authoritative Stripe snapshot.
    subscription = await stripe.subscriptions.retrieve(subscriptionId, { expand: ["latest_invoice"] });
    if (recapSubscriptionOwner(subscription) !== uid || stripeId(subscription.customer) !== customerId)
      throw new RecapBillingError("Subscription ownership changed during verification.", 403);
    assertRecapMode(subscription.livemode);
    const customer = await stripe.customers.retrieve(customerId);
    if (customer.deleted || customer.metadata.supabase_user_id !== uid || !isRecapMetadata(customer.metadata))
      throw new RecapBillingError("Subscription customer ownership could not be verified.", 403);
    const item = subscription.items.data[0];
    if (subscription.items.data.length !== 1 || item.quantity !== 1 || !validRecapPrice(item.price, subscription.livemode))
      throw new RecapBillingError("Subscription price could not be verified.");
    const { data: mapping, error: mappingError } = await db.from("meeting_recap_customers").select("stripe_customer_id").eq("user_id", uid).eq("stripe_livemode", subscription.livemode).maybeSingle();
    if (mappingError) throw new RecapBillingError("Could not verify your billing account.");
    if (mapping && mapping.stripe_customer_id !== customerId)
      throw new RecapBillingError("Subscription billing account mismatch.", 403);
    let invoices: Stripe.Invoice[] = [];
    if (["active", "past_due", "trialing"].includes(subscription.status)) {
      invoices = (await stripe.invoices.list({ subscription: subscription.id, status: "paid", limit: 3 })).data;
      for (const invoice of invoices) if (invoice.lines.has_more)
        invoice.lines.data = await stripe.invoices.listLineItems(invoice.id, { limit: 100 }).autoPagingToArray({ limit: 1000 });
    }
    const paidThrough = paidRecapThrough(subscription, invoices);
    // Trials aren't offered; no unpaid trial can accidentally unlock the paid section.
    const status = subscription.status === "trialing" ? "incomplete" : subscription.status;
    const receiptId = source.id.startsWith("checkout-confirm:")
      ? `${source.id}:${createHash("sha256").update(JSON.stringify([status, paidThrough, subscription.cancel_at_period_end])).digest("hex").slice(0, 20)}`
      : source.id;
    const result = await db.rpc("apply_meeting_recap_subscription", {
      p_event_id: receiptId, p_event_created: source.created, p_user: uid,
      p_subscription: subscription.id, p_customer: customerId, p_price: item.price.id,
      p_status: status, p_paid_through: paidThrough,
      p_cancel_at_period_end: subscription.cancel_at_period_end,
      p_canceled_at: subscription.canceled_at ? new Date(subscription.canceled_at * 1000).toISOString() : null,
      p_tenant: UUID.test(subscription.metadata.tenant_id || "") ? subscription.metadata.tenant_id : null,
      p_livemode: subscription.livemode,
      p_sync_attempt: attempt,
    });
    if (result.error) throw new RecapBillingError("Could not save your subscription. Please try again.");
    return result.data;
  } finally {
    await db.rpc("release_meeting_recap_sync", { p_user: uid, p_livemode: subscription.livemode, p_attempt: attempt });
  }
}

export async function startRecapCheckout(request: Request, tenant: TenantRow, user: User, recovery = 0): Promise<{ url: string }> {
  const origin = recapReturnOrigin(request, tenant), cfg = await recapSettings();
  assertRecapMode(cfg.billing_livemode);
  if (!cfg.enabled) throw new RecapBillingError("New Meeting Recaps subscriptions are temporarily paused.", 409);
  const stripe = recapStripe(), db = createAdminClient(), price = await checkoutPrice(cfg), customer = await recapCustomer(user);
  // Recover missed webhook deliveries and refuse a second recurring subscription.
  const subscriptions = await stripe.subscriptions.list({ customer, status: "all", limit: 100 });
  const outstanding = subscriptions.data.filter(sub => isRecapMetadata(sub.metadata) && !["canceled", "incomplete_expired"].includes(sub.status));
  if (outstanding.length) {
    const newest = outstanding.sort((a, b) => b.created - a.created)[0];
    await syncRecapSubscription(newest.id, { id: `checkout-existing:${newest.id}:${createHash("sha256").update(JSON.stringify(newest)).digest("hex").slice(0, 24)}`, created: Math.floor(Date.now() / 1000) }, user.id);
    if (newest.status === "incomplete") {
      const sessions = await stripe.checkout.sessions.list({ customer, status: "open", limit: 100 });
      const resume = sessions.data.find(s => isRecapMetadata(s.metadata) && s.metadata?.supabase_user_id === user.id && stripeId(s.subscription) === newest.id);
      if (resume?.url) return { url: resume.url };
    }
    return { url: "/meeting-recaps/account" };
  }
  const { data: lease, error } = await db.rpc("claim_meeting_recap_checkout", { p_user: user.id, p_livemode: cfg.billing_livemode, p_price: price.id, p_attempt: randomUUID() });
  if (error || !lease) throw new RecapBillingError("Could not prepare checkout. Please try again.");
  // Recover a Stripe success followed by a lost database/network response before retrying creation.
  const sessions = lease.session_id ? null : await stripe.checkout.sessions.list({ customer, limit: 100 });
  let session = lease.session_id ? await stripe.checkout.sessions.retrieve(lease.session_id) : sessions?.data.find(s => isRecapMetadata(s.metadata) && s.metadata?.checkout_attempt === lease.attempt_id);
  if (session && (stripeId(session.customer) !== customer || session.metadata?.supabase_user_id !== user.id || !isRecapMetadata(session.metadata)))
    throw new RecapBillingError("Checkout ownership could not be verified.", 403);
  if (session?.status === "complete") {
    const completedId = stripeId(session.subscription);
    if (!completedId) throw new RecapBillingError("Completed checkout has no subscription to verify.");
    const completed = await stripe.subscriptions.retrieve(completedId);
    if (recapSubscriptionOwner(completed) !== user.id || stripeId(completed.customer) !== customer)
      throw new RecapBillingError("Checkout subscription ownership could not be verified.", 403);
    if (["canceled", "incomplete_expired"].includes(completed.status)) session = { ...session, status: "expired" };
    else return { url: `/meeting-recaps/success?session_id=${encodeURIComponent(session.id)}` };
  }
  if (session?.status === "open" && lease.price_id !== price.id)
    session = await stripe.checkout.sessions.expire(session.id, {}, { idempotencyKey: `press-recaps-expire-${lease.attempt_id}` });
  if (session?.status === "expired") {
    // Persist terminal state even if the original creation outcome was lost.
    // Otherwise every retry would rediscover this same expired attempt forever.
    const terminal = await db.rpc("complete_meeting_recap_checkout", { p_user: user.id, p_livemode: cfg.billing_livemode, p_attempt: lease.attempt_id, p_session: session.id, p_url: session.url || "https://checkout.stripe.com/expired", p_expires_at: new Date(Date.now() - 1000).toISOString() });
    if (terminal.error || recovery >= 1) throw new RecapBillingError("Checkout expired. Please try again.", 409);
    return startRecapCheckout(request, tenant, user, recovery + 1);
  }
  if (session?.url && lease.session_id) return { url: session.url };
  if (!lease.claimed && !session) throw new RecapBillingError("Checkout is being prepared. Please try again in a moment.", 409);
  if (!session) {
    const age = Date.now() - new Date(lease.attempt_created_at || Date.now()).getTime();
    if (age > 23 * 3600000) throw new RecapBillingError("An earlier checkout needs review before another can be opened.", 409);
    session = await stripe.checkout.sessions.create({
      mode: "subscription", customer, client_reference_id: user.id,
      line_items: [{ price: lease.price_id, quantity: 1 }],
      payment_method_types: ["card"],
      success_url: `${origin}/meeting-recaps/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/meeting-recaps/subscribe?checkout=canceled`,
      metadata: { ...metadata, supabase_user_id: user.id, tenant_id: tenant.id, checkout_attempt: lease.attempt_id },
      subscription_data: { metadata: { ...metadata, supabase_user_id: user.id, tenant_id: tenant.id } },
    }, { idempotencyKey: `press-recaps-checkout-${lease.attempt_id}` });
  }
  assertRecapMode(session.livemode);
  if (!session.url) throw new RecapBillingError("Stripe did not return a checkout URL.");
  const saved = await db.rpc("complete_meeting_recap_checkout", { p_user: user.id, p_livemode: cfg.billing_livemode, p_attempt: lease.attempt_id, p_session: session.id, p_url: session.url, p_expires_at: new Date(session.expires_at * 1000).toISOString() });
  if (saved.error) throw new RecapBillingError("Checkout was prepared but could not be saved. Please try again.");
  return { url: session.url };
}

export async function recapAccountStatus(user: User, sessionId?: string | null) {
  const db = createAdminClient(), settings = await recapSettings(), configured = recapBillingConfigured();
  assertRecapMode(settings.billing_livemode);
  let pending = false;
  if (sessionId) {
    if (!/^cs_(test_|live_)?[A-Za-z0-9]{8,250}$/.test(sessionId)) throw new RecapBillingError("Invalid checkout reference.", 400);
    const session = await recapStripe().checkout.sessions.retrieve(sessionId);
    assertRecapMode(session.livemode);
    if (!isRecapMetadata(session.metadata) || session.metadata?.supabase_user_id !== user.id || session.client_reference_id !== user.id)
      throw new RecapBillingError("This checkout belongs to a different account.", 403);
    const subscription = stripeId(session.subscription);
    if (session.status === "complete" && session.payment_status === "paid" && subscription)
      await syncRecapSubscription(subscription, { id: `checkout-confirm:${session.id}`, created: session.created }, user.id);
    else pending = session.status !== "expired";
  }
  const initial = await db.from("meeting_recap_subscriptions").select("*").eq("user_id", user.id).eq("stripe_livemode", settings.billing_livemode).maybeSingle();
  let subscription = initial.data;
  if (initial.error) throw new RecapBillingError("Could not load your subscription.");
  if (configured && !sessionId && subscription?.stripe_subscription_id && Date.now() - Date.parse(subscription.updated_at || "1970-01-01") > 300000) {
    // Account visits repair missed lifecycle webhook deliveries. Access RPC expires on paid_through independently.
    await syncRecapSubscription(subscription.stripe_subscription_id, { id: `account-refresh:${subscription.stripe_subscription_id}:${randomUUID()}`, created: Math.floor(Date.now() / 1000) }, user.id);
    const refreshed = await db.from("meeting_recap_subscriptions").select("*").eq("user_id", user.id).eq("stripe_livemode", settings.billing_livemode).maybeSingle();
    if (refreshed.error) throw new RecapBillingError("Could not refresh your subscription.");
    subscription = refreshed.data;
  }
  return { subscription, settings, billingMode: getRecapBillingMode(), billingConfigured: configured, pending };
}

export async function startRecapPortal(request: Request, tenant: TenantRow, user: User) {
  const origin = recapReturnOrigin(request, tenant), stripe = recapStripe(), db = createAdminClient();
  const { data, error } = await db.from("meeting_recap_customers").select("stripe_customer_id").eq("user_id", user.id).eq("stripe_livemode", getRecapBillingMode() === "live").maybeSingle();
  if (error || !data) throw new RecapBillingError("No Meeting Recaps billing account was found.", 404);
  const customer = await stripe.customers.retrieve(data.stripe_customer_id);
  if (customer.deleted || customer.metadata.supabase_user_id !== user.id || !isRecapMetadata(customer.metadata)) throw new RecapBillingError("Billing account ownership could not be verified.", 403);
  assertRecapMode(customer.livemode);
  const configurations = await stripe.billingPortal.configurations.list({ active: true, limit: 100 });
  const configuration = configurations.data.find(c => isRecapMetadata(c.metadata)) || await stripe.billingPortal.configurations.create({
    metadata, business_profile: { headline: "Manage your Meeting Recaps subscription" },
    features: { invoice_history: { enabled: true }, payment_method_update: { enabled: true }, subscription_cancel: { enabled: true, mode: "at_period_end", proration_behavior: "none" }, subscription_update: { enabled: false } },
  }, { idempotencyKey: `press-recaps-portal-v1-${getRecapBillingMode()}` });
  const session = await stripe.billingPortal.sessions.create({ customer: customer.id, configuration: configuration.id, return_url: `${origin}/meeting-recaps/account` });
  return { url: session.url };
}
