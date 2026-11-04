import type Stripe from "stripe";
import { isRecapMetadata, stripeId } from "./billing-config";

export const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export function recapSubscriptionOwner(subscription: Stripe.Subscription) {
  const uid = subscription.metadata.supabase_user_id;
  return isRecapMetadata(subscription.metadata) && UUID.test(uid || "") ? uid : null;
}
export function validRecapPrice(price: Stripe.Price, livemode: boolean, amount?: number) {
  return price.livemode === livemode && price.currency === "usd" &&
    price.type === "recurring" && price.recurring?.interval === "month" &&
    price.recurring.interval_count === 1 && price.unit_amount !== null &&
    price.unit_amount >= 100 && isRecapMetadata(price.metadata) &&
    (amount === undefined || price.unit_amount === amount);
}
/** Only paid service periods grant access. Stripe's active status alone is insufficient. */
export function paidRecapThrough(subscription: Stripe.Subscription, invoices: Stripe.Invoice[]) {
  const item = subscription.items.data[0];
  if (!item || subscription.items.data.length !== 1) return null;
  const periods = invoices.filter(invoice => invoice.status === "paid" &&
    invoice.livemode === subscription.livemode && stripeId(invoice.customer) === stripeId(subscription.customer) &&
    stripeId(invoice.parent?.subscription_details?.subscription) === subscription.id)
    .flatMap(invoice => invoice.lines.data.filter(line =>
      line.parent?.subscription_item_details?.subscription_item === item.id &&
      !line.parent.subscription_item_details.proration && line.amount >= 0,
    ).map(line => line.period.end));
  if (!periods.length) return null;
  // Never grant a future service period beyond the authoritative current period.
  const end = Math.min(Math.max(...periods), item.current_period_end);
  return Number.isFinite(end) && end > 0 ? new Date(end * 1000).toISOString() : null;
}
export function recapEventSubscription(event: Stripe.Event) {
  const object = event.data.object;
  if (object.object === "subscription") return object.id;
  if (object.object === "checkout.session") return stripeId(object.subscription);
  if (object.object === "invoice") return stripeId(object.parent?.subscription_details?.subscription);
  return null;
}
