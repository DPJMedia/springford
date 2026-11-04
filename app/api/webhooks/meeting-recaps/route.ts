import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { recapStripe, assertRecapMode, isRecapMetadata } from "@/lib/meeting-recaps/billing-config";
import { recapEventSubscription } from "@/lib/meeting-recaps/billing-state";
import { syncRecapSubscription } from "@/lib/meeting-recaps/billing";
export const runtime = "nodejs";
const handled = new Set(["checkout.session.completed", "checkout.session.async_payment_succeeded", "customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted", "customer.subscription.paused", "customer.subscription.resumed", "invoice.paid", "invoice.payment_failed", "invoice.payment_action_required", "invoice.marked_uncollectible", "invoice.voided"]);
export async function POST(request: Request) {
  const secret = process.env.MEETING_RECAPS_STRIPE_WEBHOOK_SECRET;
  if (!secret) return NextResponse.json({ error: "Recap webhook is not configured." }, { status: 503 });
  const signature = request.headers.get("stripe-signature");
  if (!signature) return NextResponse.json({ error: "Missing signature." }, { status: 400 });
  let event: Stripe.Event;
  let stripe: Stripe;
  try { stripe = recapStripe(); } catch {
    return NextResponse.json({ error: "Recap billing is not configured." }, { status: 503 });
  }
  try {
    const body = await request.text();
    if (Buffer.byteLength(body) > 1024 * 1024) return new NextResponse(null, { status: 413 });
    event = stripe.webhooks.constructEvent(body, signature, secret);
  } catch {
    return NextResponse.json({ error: "Invalid webhook signature." }, { status: 400 });
  }
  try { assertRecapMode(event.livemode); } catch { return NextResponse.json({ received: true, ignored: "billing_mode" }); }
  if (!handled.has(event.type)) return NextResponse.json({ received: true });
  const object = event.data.object;
  if ((object.object === "subscription" || object.object === "checkout.session") && !isRecapMetadata(object.metadata)) return NextResponse.json({ received: true });
  const subscription = recapEventSubscription(event);
  if (!subscription) return NextResponse.json({ received: true });
  try {
    await syncRecapSubscription(subscription, { id: event.id, created: event.created });
    return NextResponse.json({ received: true });
  } catch {
    console.error("Meeting Recaps webhook synchronization failed", event.id, event.type);
    return NextResponse.json({ error: "Please retry webhook delivery." }, { status: 503 });
  }
}
