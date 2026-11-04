"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useTenant } from "@/lib/tenant/TenantProvider";
import type { RecapSettings } from "@/lib/meeting-recaps/shared";

type EventType = "free_read" | "paywall_view" | "subscribe_click" | "subscription_completed";
type Dashboard = {
  settings: RecapSettings;
  articles: {
    id: string;
    title: string;
    slug: string;
    status: string;
    meeting_date: string;
    meeting_town: string;
    sections: string[];
  }[];
  totals: Record<EventType, number>;
  events: Record<EventType, number>;
  unique_readers: number;
  subscription_completions?: { test: number; live: number; local: number };
  canConfigure: boolean;
  scope: "network" | "publication";
  billingMode: "test" | "live";
  billingConfigured: boolean;
};
const metrics: { key: EventType; label: string; eventLabel: string }[] = [
  { key: "free_read", label: "Readers using free access", eventLabel: "unique reader/recap grants" },
  { key: "paywall_view", label: "Readers reaching the paywall", eventLabel: "unique reader/recap encounters" },
  { key: "subscribe_click", label: "Readers clicking subscribe", eventLabel: "subscribe clicks" },
  { key: "subscription_completed", label: "Readers subscribing", eventLabel: "confirmed subscriptions" },
];
const count = (value: number | undefined) => (value ?? 0).toLocaleString();

export default function MeetingRecapsDashboard() {
  const tenant = useTenant();
  const [data, setData] = useState<Dashboard | null>(null);
  const [settings, setSettings] = useState<RecapSettings | null>(null);
  const [period, setPeriod] = useState("all");
  const [reload, setReload] = useState(0);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/admin/meeting-recaps?period=" + period, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || "Unable to load recap dashboard");
        if (!controller.signal.aborted) {
          setData(body);
          setSettings((current) => current ?? body.settings);
          setError("");
        }
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted)
          setError(failure instanceof Error ? failure.message : "Unable to load recap dashboard");
      });
    return () => controller.abort();
  }, [tenant.id, period, reload]);
  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setSaved(false);
    try {
      const response = await fetch("/api/admin/meeting-recaps", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settings),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Could not save settings");
      setSettings(body.settings);
      setData((current) => current ? { ...current, settings: body.settings } : current);
      setSaved(true);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not save settings");
    } finally {
      setBusy(false);
    }
  }
  const input = "mt-2 block w-full rounded-lg border border-slate-600 bg-slate-900 px-3 py-3 text-white";
  return (
    <main className="mx-auto max-w-6xl space-y-8 p-5 text-slate-100 sm:p-9">
      <header className="flex flex-wrap items-end justify-between gap-5">
        <div>
          <p className="text-xs font-bold uppercase tracking-[.2em] text-teal-300">{tenant.name} · Editorial</p>
          <h1 className="mt-3 text-3xl font-semibold">Meeting Recaps</h1>
          <p className="mt-2 text-sm text-slate-400">Publish recaps and follow reader access across both publications.</p>
        </div>
        <Link href="/admin/articles/new?recap=1" className="rounded-lg bg-teal-500 px-5 py-3 font-semibold text-slate-950">New meeting recap</Link>
      </header>
      {error && <div role="alert" className="rounded-lg bg-red-950 p-4 text-red-200">{error} <button className="ml-2 underline" onClick={() => { setSettings(null); setSaved(false); setReload((value) => value + 1); }}>Reload</button></div>}
      {!data && !error && <p>Loading recaps…</p>}
      {data && <>
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-700 bg-slate-800/50 px-5 py-4">
          <div>
            <p className="font-semibold">Stripe {data.billingMode} mode{data.billingMode === "test" ? " · No real charges" : ""}</p>
            <p className="mt-1 text-sm text-slate-400">{data.billingConfigured ? "Subscriptions are confirmed after Stripe verifies payment." : "Checkout needs Stripe configuration before readers can subscribe."}</p>
          </div>
          <label className="text-sm">Reporting period
            <select value={period} onChange={(event) => setPeriod(event.target.value)} className="ml-3 rounded border border-slate-600 bg-slate-900 px-3 py-2">
              <option value="all">All time</option><option value="30d">Last 30 days</option><option value="7d">Last 7 days</option>
            </select>
          </label>
        </div>
        <section aria-label="Paywall analytics" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {metrics.map(({ key, label, eventLabel }) => <div key={key} className="rounded-xl border border-slate-700 bg-slate-800/50 p-5">
            <p className="text-sm text-slate-300">{label}</p>
            <p className="mt-3 text-4xl font-semibold">{count(data.totals[key])}</p>
            <p className="mt-3 text-xs text-slate-400">{count(data.events[key])} {eventLabel}</p>
          </div>)}
        </section>
        <div className="space-y-2 text-xs leading-5 text-slate-400">
          <p>{count(data.unique_readers)} distinct readers · {data.scope === "network" ? "Both publications" : "This publication"} · Complete history for the selected period.</p>
          <p>Each main total counts readers once per step. Repeat visits to the same free or locked recap do not add another grant or encounter. Anonymous activity joins the reader’s account when they sign in; browsers and devices may count separately before sign-in.</p>
          {data.subscription_completions && <p>Confirmed subscription totals: {count(data.subscription_completions.test)} Stripe test · {count(data.subscription_completions.live)} live{data.subscription_completions.local > 0 ? ` · ${count(data.subscription_completions.local)} earlier local simulations` : ""}. Renewals do not count as new subscriptions.</p>}
        </div>
        <section className="overflow-hidden rounded-xl border border-slate-700">
          <div className="flex items-center justify-between border-b border-slate-700 p-5"><h2 className="text-lg font-semibold">Recaps</h2><Link className="text-sm text-teal-300 underline" href="/section/meeting-recaps">View section</Link></div>
          <div className="divide-y divide-slate-700">{data.articles.map((article) => <div key={article.id} className="flex flex-wrap items-center justify-between gap-4 p-5">
            <div><Link href={"/admin/articles/edit/" + article.id} className="font-semibold text-white hover:text-teal-300">{article.title}</Link><p className="mt-1 text-xs text-slate-400">{article.meeting_date?.slice(0, 10)} · {article.status} · {article.sections.join(", ")}</p></div>
            <Link className="text-sm text-teal-300 underline" href={article.status === "published" ? "/article/" + article.slug : "/admin/articles/edit/" + article.id}>{article.status === "published" ? "View" : "Edit & preview"}</Link>
          </div>)}{!data.articles.length && <p className="p-5 text-slate-400">No recaps yet. Create your first recap above.</p>}</div>
        </section>
        {settings && <form onSubmit={save} className="rounded-xl border border-slate-700 bg-slate-800/40 p-6">
          <h2 className="text-xl font-semibold">Subscription & editorial settings</h2>
          <p className="mt-2 text-sm text-slate-400">One shared plan for Spring-Ford Press and Phoenixville Press. Price changes apply to new subscriptions; existing subscribers keep their agreed price. The free allowance and editorial text update immediately.</p>
          <fieldset disabled={!data.canConfigure || busy} className="mt-6 space-y-5 disabled:opacity-60">
            <div className="grid gap-5 sm:grid-cols-2">
              <label className="text-sm">Monthly price (USD)<input required className={input} type="number" min="1" max="1000" step="0.01" value={(settings.monthly_price_cents / 100).toString()} onChange={(event) => setSettings({ ...settings, monthly_price_cents: Math.round(Number(event.target.value) * 100) })} /></label>
              <label className="text-sm">Free unique recaps per reader<input required className={input} type="number" min="0" max="100" value={settings.free_recaps} onChange={(event) => setSettings({ ...settings, free_recaps: Number(event.target.value) })} /></label>
            </div>
            <label className="block text-sm">Corrections email<input required type="email" maxLength={254} className={input} value={settings.report_email} onChange={(event) => setSettings({ ...settings, report_email: event.target.value })} /></label>
            <label className="block text-sm">Standard recap disclaimer<textarea required rows={4} minLength={30} maxLength={2000} className={input} value={settings.disclaimer} onChange={(event) => setSettings({ ...settings, disclaimer: event.target.value })} /></label>
            <label className="flex items-start gap-3 text-sm"><input type="checkbox" className="mt-1" checked={settings.enabled !== false} onChange={(event) => setSettings({ ...settings, enabled: event.target.checked })} /><span>Accept new Meeting Recaps subscriptions<span className="mt-1 block text-xs text-slate-400">Existing subscribers retain paid access if new subscriptions are paused.</span></span></label>
            {data.canConfigure ? <button className="rounded-lg bg-teal-500 px-5 py-3 font-semibold text-slate-950" disabled={busy}>{busy ? "Saving…" : "Save settings"}</button> : <p className="text-sm">A network administrator can change these shared settings.</p>}
          </fieldset>
          {saved && <p role="status" className="mt-4 text-teal-300">Settings saved.</p>}
        </form>}
      </>}
    </main>
  );
}
