import Stripe from "stripe";

export const RECAP_BILLING_PURPOSE = "meeting_recaps";
export class RecapBillingError extends Error {
  constructor(message: string, public status = 503) { super(message); }
}
export function getRecapBillingMode(): "test" | "live" {
  const mode = process.env.MEETING_RECAPS_STRIPE_MODE || "test";
  if (mode !== "test" && mode !== "live")
    throw new RecapBillingError("Invalid Meeting Recaps billing mode");
  return mode;
}
export function recapStripeKey() {
  const mode = getRecapBillingMode();
  const key = process.env.MEETING_RECAPS_STRIPE_SECRET_KEY || "";
  // Donation billing credentials are deliberately never a fallback.
  if (!new RegExp(`^(sk|rk)_${mode}_[A-Za-z0-9]+$`).test(key))
    throw new RecapBillingError(`Meeting Recaps ${mode} billing is not configured yet.`);
  return key;
}
export function recapBillingConfigured() {
  try { recapStripeKey(); return true; } catch { return false; }
}
export function recapStripe() {
  return new Stripe(recapStripeKey(), { maxNetworkRetries: 2, timeout: 15000 });
}
export function assertRecapMode(livemode: boolean) {
  if (livemode !== (getRecapBillingMode() === "live"))
    throw new RecapBillingError("Meeting Recaps billing mode does not match its configuration.");
}
export function isRecapMetadata(metadata: Stripe.Metadata | null | undefined) {
  return metadata?.purpose === RECAP_BILLING_PURPOSE;
}
export const stripeId = (value: string | { id: string } | null | undefined) =>
  typeof value === "string" ? value : value?.id || null;
