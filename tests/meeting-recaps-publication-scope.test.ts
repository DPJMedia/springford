import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  class BillingError extends Error { constructor(message: string, public status = 503) { super(message); } }
  return {
    slug: "spring-ford", article: {} as Record<string, unknown>,
    authUser: vi.fn(), identity: vi.fn(), admin: vi.fn(), from: vi.fn(), rpc: vi.fn(),
    status: vi.fn(), checkout: vi.fn(), portal: vi.fn(), BillingError,
  };
});
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NOT_FOUND"); }, redirect: () => { throw new Error("LOGIN_REDIRECT"); } }));
vi.mock("@/lib/tenant/loadTenantForPage", () => ({ loadTenantForPage: async () => ({ id: "tenant-current", slug: mocks.slug, domain: "example.press", name: "Current Press", section_config: null }) }));
vi.mock("@/lib/tenant/getTenantForApiRoute", () => ({ getTenantForApiRoute: async () => ({ id: "tenant-current", slug: mocks.slug }) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { getUser: mocks.authUser } }) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: mocks.from, rpc: mocks.rpc }) }));
vi.mock("@/lib/meeting-recaps/server", () => ({ recapIdentity: mocks.identity, recapSettings: vi.fn() }));
vi.mock("@/lib/api/requireTenantAdmin", () => ({ requireTenantAdmin: mocks.admin }));
vi.mock("@/lib/meeting-recaps/billing", () => ({
  recapAccountStatus: mocks.status, startRecapCheckout: mocks.checkout, startRecapPortal: mocks.portal,
  RecapBillingError: mocks.BillingError, getRecapBillingMode: () => "test", recapBillingConfigured: () => false, updateRecapPriceConfiguration: vi.fn(),
}));
vi.mock("@/components/seo/ArticleJsonLd", () => ({ ArticleJsonLd: () => null }));
vi.mock("@/components/meeting-recaps/MeetingRecapReader", () => ({ MeetingRecapReader: () => null }));
vi.mock("@/app/article/[slug]/ArticleContent", () => ({ ArticleContent: () => null }));
import { articleVisibilityForPublication, recapsEnabled, supportsMeetingRecaps } from "../lib/meeting-recaps/shared";
import ArticlePage from "../app/article/[slug]/page";
import { requireRecapReader } from "../lib/meeting-recaps/require-reader";
import { GET as statusGet } from "../app/api/meeting-recaps/status/route";
import { POST as checkoutPost } from "../app/api/meeting-recaps/checkout/route";
import { POST as portalPost } from "../app/api/meeting-recaps/portal/route";
import { POST as readPost } from "../app/api/meeting-recaps/read/route";
import { GET as adminGet, PATCH as adminPatch } from "../app/api/admin/meeting-recaps/route";

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NEXT_PUBLIC_MEETING_RECAPS_ENABLED", "1");
  mocks.slug = "spring-ford";
  mocks.article = { id: "article-one", slug: "ordinary-news", title: "Ordinary reporting", sections: ["local"], visibility: "newsletter_subscribers", content: "FULL_NEWS_BODY", content_blocks: [{ type: "text", content: "FULL_NEWS_BODY", order: 0 }] };
  mocks.authUser.mockResolvedValue({ data: { user: null }, error: null });
  mocks.identity.mockResolvedValue({ user: { id: "reader" }, subject: "user:reader", guestHash: "a".repeat(64) });
  mocks.status.mockResolvedValue({ subscription: null, billingMode: "test" });
  mocks.checkout.mockResolvedValue({ url: "https://checkout.stripe.com/test" });
  mocks.portal.mockResolvedValue({ url: "https://billing.stripe.com/test" });
  mocks.rpc.mockResolvedValue({ data: { mode: "free" }, error: null });
  mocks.admin.mockResolvedValue({ ok: true, isSuperAdmin: true });
  mocks.from.mockImplementation(() => {
    const q = { select: () => q, eq: () => q, lte: () => q, contains: () => q,
      single: async () => ({ data: mocks.article, error: null }),
      maybeSingle: async () => ({ data: { id: "article-one" }, error: null }),
      insert: async () => ({ error: null }),
    };
    return q;
  });
});
afterEach(() => vi.unstubAllEnvs());
const request = (path: string, method = "POST") => new Request("https://example.press" + path, { method, headers: { Origin: "https://example.press", "Content-Type": "application/json" }, ...(method === "GET" ? {} : { body: JSON.stringify({ articleId: "10000000-0000-4000-8000-000000000101" }) }) });
async function articleProps() {
  const page = await ArticlePage({ params: Promise.resolve({ slug: "ordinary-news" }) }) as ReactElement<{ children: ReactElement<{ initialArticle: Record<string, unknown>; subscriberArticlePaywall: boolean }>[] }>;
  return page.props.children[1].props;
}

describe("publication-scoped Meeting Recaps rollout", () => {
  it.each(["spring-ford", "phoenixville-press", "phoenixville"])("enables the approved publication %s", (slug) => {
    expect(supportsMeetingRecaps(slug)).toBe(true);
    expect(recapsEnabled(slug)).toBe(true);
    expect(articleVisibilityForPublication("newsletter_subscribers", slug)).toBe("public");
    expect(articleVisibilityForPublication("admin_only", slug)).toBe("admin_only");
  });
  it("keeps the no-argument global flag check and leaves other publications disabled", () => {
    expect(recapsEnabled()).toBe(true);
    for (const slug of ["pottstown", "unknown", ""]) {
      expect(supportsMeetingRecaps(slug)).toBe(false);
      expect(recapsEnabled(slug)).toBe(false);
      for (const visibility of ["public", "newsletter_subscribers", "admin_only"] as const) expect(articleVisibilityForPublication(visibility, slug)).toBe(visibility);
    }
    vi.stubEnv("NEXT_PUBLIC_MEETING_RECAPS_ENABLED", "0");
    expect(recapsEnabled()).toBe(false);
    expect(recapsEnabled("spring-ford")).toBe(false);
    expect(articleVisibilityForPublication("newsletter_subscribers", "spring-ford")).toBe("newsletter_subscribers");
  });
  it("preserves Pottstown’s newsletter paywall while freeing approved publications’ normal news", async () => {
    mocks.slug = "pottstown";
    const restricted = await articleProps();
    expect(restricted.subscriberArticlePaywall).toBe(true);
    expect(restricted.initialArticle.content).toBe("");
    expect(restricted.initialArticle.content_blocks).toEqual([]);
    for (const slug of ["spring-ford", "phoenixville-press"]) {
      mocks.slug = slug;
      const free = await articleProps();
      expect(free.subscriberArticlePaywall).toBe(false);
      expect(free.initialArticle.content).toBe("FULL_NEWS_BODY");
    }
  });
  it("still serves ordinary public Pottstown news without normalization or a new paywall", async () => {
    mocks.slug = "pottstown";
    mocks.article.visibility = "public";
    const props = await articleProps();
    expect(props.subscriberArticlePaywall).toBe(false);
    expect(props.initialArticle.content).toBe("FULL_NEWS_BODY");
  });
  it("does not expose paid account screens on Pottstown", async () => {
    mocks.slug = "pottstown";
    await expect(requireRecapReader("/meeting-recaps/account")).rejects.toThrow("NOT_FOUND");
    expect(mocks.authUser).not.toHaveBeenCalled();
  });
  it("returns 404 for every reader/billing/admin recap endpoint on Pottstown before account or data changes", async () => {
    mocks.slug = "pottstown";
    for (const [handler, path, method] of [
      [statusGet, "/api/meeting-recaps/status", "GET"], [readPost, "/api/meeting-recaps/read", "POST"],
      [checkoutPost, "/api/meeting-recaps/checkout", "POST"], [portalPost, "/api/meeting-recaps/portal", "POST"],
      [adminGet, "/api/admin/meeting-recaps", "GET"], [adminPatch, "/api/admin/meeting-recaps", "PATCH"],
    ] as const) expect((await handler(request(path, method))).status).toBe(404);
    for (const action of [mocks.authUser, mocks.identity, mocks.from, mocks.rpc, mocks.admin, mocks.checkout, mocks.portal, mocks.status]) expect(action).not.toHaveBeenCalled();
  });
  it("retains the authenticated status endpoint on both approved real publications", async () => {
    mocks.authUser.mockResolvedValue({ data: { user: { id: "reader" } } });
    for (const slug of ["spring-ford", "phoenixville-press"]) {
      mocks.slug = slug;
      expect((await statusGet(request("/api/meeting-recaps/status", "GET"))).status).toBe(200);
    }
    expect(mocks.status).toHaveBeenCalledTimes(2);
  });
});
