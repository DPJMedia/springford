"use client";
import { useState } from "react";
import Link from "next/link";
import {
  formatRecapPrice,
  type RecapAccess,
  type RecapSettings,
} from "@/lib/meeting-recaps/shared";
export function RecapAccessPanel({ access }: { access: RecapAccess }) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function subscribe() {
    setBusy(true);
    try {
      const r = await fetch("/api/meeting-recaps/checkout", { method: "POST" });
      const data = await r.json();
      if (!r.ok || typeof data.url !== "string") throw new Error(data.error);
      window.location.assign(data.url);
    } catch {
      setError("Could not open checkout. Please try again.");
      setBusy(false);
    }
  }
  if (access.mode !== "locked") return null;
  const offersOpen = access.settings.enabled !== false;
  return (
    <section
      className="not-prose relative my-8 overflow-hidden rounded-xl border border-[#b8ced4] bg-[#f1f6f7] p-7 text-center sm:p-10"
      aria-labelledby="recap-paywall-heading"
    >
      <div
        className="mx-auto mb-4 flex h-11 w-11 items-center justify-center rounded-full bg-white text-[#24596b]"
        aria-hidden="true"
      >
        ▤
      </div>
      <p className="mb-3 text-xs font-bold uppercase tracking-[.2em] text-[#397b8d]">
        Meeting Recaps · Two publications, one subscription
      </p>
      <h2
        id="recap-paywall-heading"
        className="font-serif text-3xl font-bold text-[#173b47]"
      >
        {offersOpen ? "Stay in the room." : "Subscriptions are temporarily paused."}
      </h2>
      <p className="mx-auto mt-4 max-w-lg text-base leading-7 text-[#4b626b]">
        {!offersOpen
          ? "New subscriptions are not available right now. Existing subscribers can still log in to read Meeting Recaps."
          : access.settings.free_recaps === 0
          ? "Meeting Recaps are included with a subscription."
          : access.settings.free_recaps === 1
            ? "You’ve used your free meeting recap."
            : `You’ve used your ${access.settings.free_recaps} free meeting recaps.`}
        {offersOpen && " Get every discussion, decision and next step across Spring-Ford Press and Phoenixville Press."}
      </p>
      {offersOpen && <>
      <p className="mt-6 text-4xl font-bold text-[#173b47]">
        {formatRecapPrice(access.settings.monthly_price_cents)}
        <span className="text-base font-normal"> / month</span>
      </p>
      <button
        onClick={() => void subscribe()}
        disabled={busy}
        className="mt-6 rounded-full bg-[#287f98] px-8 py-3.5 text-sm font-bold text-white transition hover:bg-[#1c6479] disabled:opacity-60"
      >
        {busy ? "Opening…" : "Subscribe to Meeting Recaps"}
      </button>
      </>}
      <p className="mt-4 text-sm text-[#526871]">
        {access.signedIn ? (
          <>One subscription works on both sites. <Link className="font-semibold underline" href="/meeting-recaps/account">Manage subscription</Link></>
        ) : (
          <>
            Already a subscriber?{" "}
            <Link
              className="font-semibold underline"
              href={
                "/login?returnTo=" +
                encodeURIComponent("/article/" + access.article.slug)
              }
            >
              Log in
            </Link>
          </>
        )}
      </p>
      {access.settings.articles_free && <p className="mt-3 text-xs text-[#526871]">
        Regular news articles stay free for everyone.
      </p>}
      {error && (
        <p className="mt-3 text-sm text-red-700" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
export function RecapDisclaimer({
  access,
  settings,
  title,
}: {
  access?: RecapAccess;
  settings?: Pick<RecapSettings, "report_email" | "disclaimer">;
  title: string;
}) {
  const config = access?.settings || settings;
  const email = config?.report_email || "news@dpjmedia.com";
  const text =
    config?.disclaimer ||
    "This recap was prepared with AI assistance and reviewed by our editorial team. It should not be considered official meeting minutes. Please consult the municipality’s official records for the complete account.";
  return (
    <aside className="not-prose mt-9 border-t border-gray-200 pt-5 text-sm leading-6 text-[color:var(--color-medium)]">
      <p>{text}</p>
      <a
        className="mt-2 inline-flex font-semibold text-[#287f98] underline underline-offset-4"
        href={
          "mailto:" +
          email +
          "?subject=" +
          encodeURIComponent("Correction request: " + title)
        }
      >
        Report an issue
      </a>
    </aside>
  );
}
