"use client";
import Link from "next/link";
import { useTenant } from "@/lib/tenant/TenantProvider";
export function LocalTestingBarClient() {
  const tenant = useTenant();
  async function switchSite(value: string) {
    await fetch("/api/meeting-recaps/local-publication", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ publication: value }),
    });
    // A full reload replaces the server-rendered tenant context after the cookie changes.
    window.location.assign(
      new URL("/section/meeting-recaps", window.location.origin).href,
    );
  }
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-950">
      <span>
        <strong>LOCAL PREVIEW</strong> · Fictional sample content · Test accounts
      </span>
      <div className="flex items-center gap-3">
        <select
          aria-label="Preview publication"
          value={tenant.slug}
          onChange={(e) => void switchSite(e.target.value)}
          className="rounded border border-amber-300 bg-white px-2 py-1"
        >
          <option value="spring-ford">Spring-Ford Press</option>
          <option value="phoenixville">Phoenixville Press</option>
        </select>
        <Link href="/local-testing" className="font-semibold underline">
          Test accounts
        </Link>
        <Link href="/admin/meeting-recaps" className="underline">
          Recap dashboard
        </Link>
      </div>
    </div>
  );
}
