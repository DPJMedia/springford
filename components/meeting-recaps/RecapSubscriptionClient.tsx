"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { formatRecapPrice, type RecapSettings } from "@/lib/meeting-recaps/shared";

type Subscription = {
  status: string;
  paid_through: string | null;
  cancel_at_period_end?: boolean;
  stripe_customer_id?: string | null;
  stripe_subscription_id?: string | null;
};
type BillingStatus = {
  subscription: Subscription | null;
  settings: RecapSettings;
  billingMode: "test" | "live";
  billingConfigured: boolean;
  pending: boolean;
};
function hasAccess(subscription: Subscription | null) {
  return !!subscription && ["active", "trialing"].includes(subscription.status) &&
    !!subscription.paid_through && Date.parse(subscription.paid_through) > Date.now();
}
function displayStatus(status: string | undefined) {
  const labels: Record<string, string> = {
    active: "Active", trialing: "Trial", past_due: "Payment needs attention", unpaid: "Payment needed",
    canceled: "Ended", incomplete: "Payment incomplete", incomplete_expired: "Checkout expired", paused: "Paused",
  };
  return status ? labels[status] || "Inactive" : "No subscription";
}

export function RecapSubscriptionClient({ view, email, sessionId, canceled = false }: {
  view: "subscribe" | "account" | "success";
  email: string;
  sessionId?: string;
  canceled?: boolean;
}) {
  const [status, setStatus] = useState<BillingStatus | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [checking, setChecking] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const active = status ? hasAccess(status.subscription) : false;

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    async function check(count: number) {
      try {
        const query = sessionId ? `?${new URLSearchParams({ session_id: sessionId })}` : "";
        const response = await fetch(`/api/meeting-recaps/status${query}`, { cache: "no-store", signal: controller.signal });
        const data = await response.json();
        if (!response.ok) throw new Error(response.status === 401 ? "Please sign in again to check your subscription." : "We couldn’t check your subscription. Please try again.");
        if (stopped) return;
        setStatus(data as BillingStatus);
        setError("");
        if (view === "success" && !hasAccess(data.subscription) && count < 6) {
          timer = setTimeout(() => void check(count + 1), Math.min((count + 1) * 1000, 5000));
        } else setChecking(false);
      } catch (cause) {
        if (!stopped) {
          setError(cause instanceof Error ? cause.message : "Could not check your subscription.");
          setChecking(false);
        }
      }
    }
    void check(0);
    return () => { stopped = true; controller.abort(); if (timer) clearTimeout(timer); };
  }, [view, sessionId, attempt]);

  async function openBilling(endpoint: "checkout" | "portal") {
    setBusy(endpoint);
    setError("");
    try {
      const response = await fetch(`/api/meeting-recaps/${endpoint}`, { method: "POST" });
      const result = await response.json();
      if (!response.ok || typeof result.url !== "string") throw new Error(result.error || "Could not open billing. Please try again.");
      window.location.assign(result.url);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not open billing. Please try again.");
      setBusy("");
    }
  }
  function retry() { setChecking(true); setError(""); setAttempt((n) => n + 1); }

  const title = view === "success"
    ? active ? "You’re in." : checking ? "Confirming your subscription…" : "Your subscription isn’t active yet."
    : view === "account" ? "Your Meeting Recaps." : active ? "You already have access." : "Follow every meeting.";
  const canManage = !!status?.subscription?.stripe_customer_id;
  const canStartCheckout = !active && !["past_due", "unpaid", "paused"].includes(status?.subscription?.status || "");

  return (
    <main className="mx-auto max-w-2xl px-5 py-12 sm:py-16">
      <Link href="/section/meeting-recaps" className="text-sm font-semibold text-[#287f98] underline underline-offset-4">← Meeting Recaps</Link>
      <section className="mt-8 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-9" aria-busy={checking}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs font-bold uppercase tracking-[.16em] text-[#397b8d]">One subscription. Both publications.</p>
          {status?.billingMode === "test" && <span className="rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-bold text-amber-900">Stripe test mode</span>}
        </div>
        <h1 className="mt-4 font-serif text-4xl font-bold leading-tight text-[#173b47]" aria-live="polite">{title}</h1>
        <p className="mt-4 leading-7 text-slate-600">
          {active ? "Your account unlocks every Meeting Recap on Spring-Ford Press and Phoenixville Press. Sign in with this same account on either site."
            : view === "success" ? checking ? "We’re checking your payment with Stripe. Access starts after payment is confirmed." : "Payment may still be processing, or checkout may not have completed. You can check again or return to your subscription."
            : "The discussion, decisions and next steps from local meetings, together in one place. Regular news articles remain free."}
        </p>
        <p className="mt-5 break-all text-sm text-slate-600">Signed in as <strong className="text-slate-800">{email}</strong></p>

        {canceled && !active && <p className="mt-5 rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm leading-6">Checkout was canceled. Your subscription has not changed.</p>}
        {status?.billingMode === "test" && <p className="mt-5 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-950">This is a Stripe test checkout. Use a Stripe test card; no real money moves. Test subscriptions are separate from live subscriptions.</p>}
        {view !== "success" && !active && status && <p className="mt-7 text-4xl font-bold text-[#173b47]">{formatRecapPrice(status.settings.monthly_price_cents)}<span className="text-base font-normal text-slate-600"> / month</span></p>}

        {view === "account" && status && <dl className="mt-6 space-y-3 rounded-lg bg-slate-50 p-5 text-sm">
          <div className="flex justify-between gap-4"><dt className="text-slate-600">Subscription</dt><dd className="font-semibold text-slate-900">{displayStatus(status.subscription?.status)}</dd></div>
          {status.subscription?.paid_through && <div className="flex justify-between gap-4"><dt className="text-slate-600">{status.subscription.cancel_at_period_end ? "Access through" : "Current access through"}</dt><dd className="font-semibold text-slate-900">{new Date(status.subscription.paid_through).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}</dd></div>}
          {status.subscription?.cancel_at_period_end && <p className="border-t border-slate-200 pt-3 leading-6 text-slate-600">Cancellation is scheduled. You can keep reading until the date above.</p>}
        </dl>}

        {view === "success" && !active && <div className="mt-6 flex flex-wrap gap-3">
          <button type="button" onClick={retry} disabled={checking} className="rounded-full bg-[#287f98] px-6 py-3 text-sm font-bold text-white disabled:opacity-50">{checking ? "Checking payment…" : "Check again"}</button>
          <Link href="/meeting-recaps/account" className="rounded-full border border-slate-300 px-6 py-3 text-sm font-semibold">View subscription</Link>
        </div>}
        {active && <Link href="/section/meeting-recaps" className="mt-7 inline-flex rounded-full bg-[#287f98] px-7 py-3 text-sm font-bold text-white">Read the recaps →</Link>}
        {view !== "success" && status && canStartCheckout && <button type="button" disabled={!!busy || !status.billingConfigured || !status.settings.enabled} onClick={() => void openBilling("checkout")} className="mt-7 w-full rounded-full bg-[#287f98] px-6 py-3.5 text-sm font-bold text-white disabled:opacity-50">{busy === "checkout" ? "Opening Stripe…" : "Continue to secure checkout"}</button>}
        {view === "account" && canManage && <div className="mt-6"><button type="button" disabled={!!busy || !status?.billingConfigured} onClick={() => void openBilling("portal")} className="rounded-full border border-[#287f98] px-6 py-3 text-sm font-bold text-[#287f98] disabled:opacity-50">{busy === "portal" ? "Opening billing…" : "Manage billing"}</button><p className="mt-3 text-xs leading-5 text-slate-500">Update your payment method, view invoices or cancel through Stripe.</p></div>}
        {view === "subscribe" && (active || canManage) && <Link href="/meeting-recaps/account" className="mt-5 block text-sm font-semibold text-[#287f98] underline">Manage your subscription</Link>}
        {status && !status.settings.enabled && !active && <p className="mt-4 text-sm leading-6 text-slate-600">Meeting Recaps subscriptions are not open yet.</p>}
        {status && !status.billingConfigured && <p className="mt-4 text-sm leading-6 text-slate-600">{status.billingMode === "test" ? "Test billing has not been connected yet." : "Billing is temporarily unavailable. Please try again shortly."}</p>}
        {checking && view !== "success" && <p className="mt-6 text-sm text-slate-500" role="status">Checking your subscription…</p>}
        {error && <div className="mt-5 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800" role="alert"><p>{error}</p><button type="button" onClick={retry} disabled={checking} className="mt-2 font-semibold underline">Try again</button></div>}
        <p className="mt-7 border-t border-slate-200 pt-5 text-xs leading-6 text-slate-500">Use the same email and password on both publications. Your subscription follows your account; each site may ask you to sign in. <Link className="underline" href="/profile">Account profile</Link></p>
      </section>
    </main>
  );
}
