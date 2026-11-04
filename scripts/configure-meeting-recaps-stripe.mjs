/** Prepare non-charging Stripe catalog/portal objects. Never creates customers or payments. */
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import Stripe from "stripe";

const mode = process.argv.find(value => value.startsWith("--mode="))?.split("=")[1] || "test";
if (!["test", "live"].includes(mode)) throw new Error("Choose --mode=test or --mode=live");
let key = process.env.MEETING_RECAPS_STRIPE_SECRET_KEY;
if (process.argv.includes("--use-main-stripe-key")) {
  if (mode !== "live") throw new Error("The main key may only be selected with explicit --mode=live");
  const text = await readFile(resolve(process.env.RECAPS_SOURCE_DIR || ".", ".env.local"), "utf8");
  key = text.match(/^STRIPE_SECRET_KEY\s*=\s*["']?([^\s"']+)/m)?.[1];
}
if (!new RegExp(`^(sk|rk)_${mode}_[A-Za-z0-9]+$`).test(key || "")) throw new Error(`A ${mode} Stripe key is required`);
const stripe = new Stripe(key, { maxNetworkRetries: 2, timeout: 15000 });
const purpose = "meeting_recaps", amount = 499;
const account = await stripe.accounts.retrieve();
const products = await stripe.products.list({ active: true, limit: 100 });
const product = products.data.find(value => value.metadata.purpose === purpose) || await stripe.products.create({
  name: "Meeting Recaps", description: "Meeting Recaps across Spring-Ford Press and Phoenixville Press", metadata: { purpose },
}, { idempotencyKey: `press-recaps-product-v1-${mode === "live"}` });
const lookupKey = `press-recaps-usd-month-${amount}-v1`;
const prices = await stripe.prices.list({ lookup_keys: [lookupKey], active: true, limit: 1 });
const price = prices.data[0] || await stripe.prices.create({ product: product.id, unit_amount: amount, currency: "usd", recurring: { interval: "month" }, lookup_key: lookupKey, metadata: { purpose } }, { idempotencyKey: `press-recaps-price-v1-${mode === "live"}-${amount}` });
if (price.livemode !== (mode === "live") || price.unit_amount !== amount || price.currency !== "usd" || price.recurring?.interval !== "month" || price.recurring.interval_count !== 1 || price.metadata.purpose !== purpose || price.product !== product.id)
  throw new Error("Existing catalog price does not match Meeting Recaps; no payments were created.");
const portals = await stripe.billingPortal.configurations.list({ active: true, limit: 100 });
const portal = portals.data.find(value => value.metadata.purpose === purpose) || await stripe.billingPortal.configurations.create({
  metadata: { purpose }, business_profile: { headline: "Manage your Meeting Recaps subscription" },
  features: { invoice_history: { enabled: true }, payment_method_update: { enabled: true }, subscription_cancel: { enabled: true, mode: "at_period_end", proration_behavior: "none" }, subscription_update: { enabled: false } },
}, { idempotencyKey: `press-recaps-portal-v1-${mode}` });
const report = { account_id: account.id, mode, product_id: product.id, price_id: price.id, monthly_price_cents: amount, currency: "usd", portal_configuration_id: portal.id, webhook_api_version: "2026-01-28.clover", payments_created: 0, verified_at: new Date().toISOString() };
const output = resolve(process.env.RECAPS_SOURCE_DIR || ".", ".local-meeting-recaps");
await mkdir(output, { recursive: true });
await writeFile(resolve(output, `stripe-${mode}-setup.json`), JSON.stringify(report, null, 2) + "\n", { mode: 0o600 });
console.log(JSON.stringify(report, null, 2));
