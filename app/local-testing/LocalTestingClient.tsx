"use client";
import { useState } from "react";
import Link from "next/link";
export default function LocalTesting() {
  const [busy, setBusy] = useState(""),
    [error, setError] = useState("");
  async function start(scenario: string) {
    setBusy(scenario);
    setError("");
    try {
      const r = await fetch("/api/meeting-recaps/local-scenario", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scenario }),
      });
      if (!r.ok) throw new Error("Could not switch local account");
      window.location.assign(
        scenario === "editor"
          ? "/admin/meeting-recaps"
          : "/section/meeting-recaps",
      );
    } catch {
      setError("Could not open the local scenario. Please try again.");
      setBusy("");
    }
  }
  return (
    <main className="mx-auto max-w-5xl px-6 py-12">
      <Link href="/" className="text-sm text-[#287f98] underline">
        ← Back to the preview
      </Link>
      <p className="mt-10 text-xs font-bold uppercase tracking-[.2em] text-[#397b8d]">
        Meeting Recaps · Local test lab
      </p>
      <h1 className="mt-3 font-serif text-4xl font-bold text-[#173b47]">
        Three readers. The same publication.
      </h1>
      <p className="mt-4 max-w-2xl leading-7 text-slate-600">
        Use a separate browser for each scenario. All accounts, content and
        demo subscriptions below exist only on this computer. The subscription page uses Stripe test checkout when configured; test cards never move real money.
      </p>
      <div className="mt-9 grid gap-5 md:grid-cols-3">
        {[
          [
            "guest",
            "1 · Signed out",
            "Read one recap for free, then open another to see the preview and paywall.",
          ],
          [
            "reader",
            "2 · Free account",
            "Sign in as the free reader. Any recap already used by this account or browser remains used.",
          ],
          [
            "premium",
            "3 · Premium account",
            "Read every recap on both publications. Switch the publication in the yellow preview bar.",
          ],
        ].map(([key, title, description]) => (
          <section
            key={key}
            className="flex flex-col rounded-xl border border-slate-200 bg-white p-6"
          >
            <h2 className="font-serif text-2xl font-bold">{title}</h2>
            <p className="my-4 flex-1 text-sm leading-6 text-slate-600">
              {description}
            </p>
            <button
              disabled={!!busy}
              onClick={() => void start(key)}
              className="rounded-full bg-[#287f98] px-5 py-3 text-sm font-bold text-white"
            >
              {busy === key ? "Opening…" : "Open this scenario"}
            </button>
          </section>
        ))}
      </div>
      {error && (
        <p className="mt-4 text-red-700" role="alert">
          {error}
        </p>
      )}
      <section className="mt-8 rounded-xl border border-slate-200 bg-white p-6">
        <h2 className="font-serif text-2xl font-bold">Editorial dashboard</h2>
        <p className="my-3 text-sm text-slate-600">
          Create or edit recaps, assign multiple sections, change the price and
          free allowance, and inspect the paywall funnel.
        </p>
        <button
          onClick={() => void start("editor")}
          className="font-semibold text-[#287f98] underline"
        >
          Open as local editor →
        </button>
      </section>
      <p className="mt-6 text-sm text-slate-500">
        Manual login: reader@local.press · premium@local.press ·
        editor@local.press
        <br />
        Local-only demo password: <code>RecapsLocal!26</code>
      </p>
    </main>
  );
}
