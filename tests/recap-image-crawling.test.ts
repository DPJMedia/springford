import { describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/tenant/getTenantFromHeaders", () => ({
  getTenantFromHeaders: () => ({ tenantId: "spring-ford" }),
}));
vi.mock("@/lib/tenant/getTenant", () => ({
  getTenantById: async () => ({ name: "Spring-Ford Press", domain: "springford.press" }),
}));

import robots from "../app/robots";
import { getOptimizedOgImageUrl } from "../lib/seo/ogImage";

describe("recap image crawler access", () => {
  it("allows the actual social image URL while excluding other API and account routes", async () => {
    const config = await robots();
    const rules = Array.isArray(config.rules) ? config.rules : [config.rules];
    const rule = rules.find((entry) => entry.userAgent === "*")!;
    const list = (value: string | string[] | undefined) => typeof value === "string" ? [value] : value ?? [];
    // RFC 9309: the longest matching path wins, with Allow winning a tie.
    const allowed = (url: string) => {
      const path = new URL(url, "https://www.springford.press").pathname;
      const longest = (paths: string[]) => Math.max(-1, ...paths.filter((p) => path.startsWith(p)).map((p) => p.length));
      return longest(list(rule.allow)) >= longest(list(rule.disallow));
    };
    const thumbnail = "https://www.springford.press/api/meeting-recaps/thumbnail?town=Limerick&date=2026-12-01";
    expect(allowed(getOptimizedOgImageUrl(thumbnail)!)).toBe(true);
    expect(allowed(thumbnail)).toBe(true);
    expect(allowed("/article/limerick-township-board-of-supervisors-december-1-2026")).toBe(true);
    for (const path of ["/api/meeting-recaps/read", "/api/admin/meeting-recaps", "/api/newsletter/send-campaign", "/admin", "/profile", "/auth/callback"]) {
      expect(allowed(path), path).toBe(false);
    }
    expect(config.sitemap).toBe("https://www.springford.press/sitemap.xml");
  });
});
