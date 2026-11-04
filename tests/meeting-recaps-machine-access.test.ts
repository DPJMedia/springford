import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { TenantRow } from "../lib/types/database";

const mocks = vi.hoisted(() => ({
  from: vi.fn(), select: vi.fn(), eq: vi.fn(), not: vi.fn(), lte: vi.fn(),
  article: null as Record<string, unknown> | null,
  list: [] as Record<string, unknown>[],
  tenant: { id: "tenant-springford", slug: "spring-ford", name: "Spring-Ford Press", domain: "springford.press", section_config: null },
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: mocks.from }) }));
vi.mock("@/lib/tenant/resolveTenantFromRequest", () => ({ resolveTenantFromHeaders: async () => mocks.tenant }));
vi.mock("mcp-handler", () => ({
  createMcpHandler: (register: (server: unknown) => void) => {
    const callbacks = new Map<string, (args: Record<string, unknown>) => Promise<unknown>>();
    register({ registerTool: (name: string, _definition: unknown, callback: (args: Record<string, unknown>) => Promise<unknown>) => callbacks.set(name, callback) });
    return async (request: Request) => {
      const input = await request.json();
      const callback = callbacks.get(input.tool || "get_article");
      if (!callback) throw new Error("Missing registered article tool");
      return Response.json(await callback(input.arguments || {}));
    };
  },
}));
import { getArticleBySlug, getLatestArticles } from "../lib/content/articleSource";
import { POST as machinePost } from "../app/api/[transport]/route";
import { GET as llmsGet } from "../app/llms.txt/route";

const terminalSecret = "TERMINAL_PAID_RECAP_BODY_MUST_STAY_PRIVATE";
const laterBlockSecret = "LATER_PAID_BLOCK_MUST_STAY_PRIVATE";
const legacySecret = "LEGACY_PAID_BODY_MUST_STAY_PRIVATE";
const publicIntroduction = "This is the public introduction to the meeting recap. ".repeat(20);
function fixture(patch: Record<string, unknown> = {}) {
  return {
    id: "recap-one", tenant_id: mocks.tenant.id, slug: "limerick-meeting-recap", title: "Limerick meeting recap",
    subtitle: "The meeting’s public overview", excerpt: "A public introduction.", image_url: "/thumbnail.svg",
    sections: ["limerick", "meeting-recaps"], section: "limerick", category: "Local news", tags: ["limerick"],
    author_name: "Editorial Team", published_at: "2026-10-17T10:00:00Z", updated_at: null,
    content: legacySecret,
    content_blocks: [
      { id: "later", type: "text", content: laterBlockSecret, order: 2 },
      { id: "image", type: "image", url: "https://private.invalid/paid-image", caption: "Private image caption", order: 0 },
      { id: "intro", type: "text", content: publicIntroduction + terminalSecret, order: 1 },
    ],
    ...patch,
  };
}
const tenant = () => mocks.tenant as TenantRow;
beforeEach(() => {
  vi.clearAllMocks();
  mocks.article = fixture();
  mocks.list = [mocks.article];
  mocks.from.mockImplementation(() => {
    const query = {
      select: (columns: string) => { mocks.select(columns); return query; },
      eq: (column: string, value: unknown) => { mocks.eq(column, value); return query; },
      not: (column: string, operator: string, value: unknown) => { mocks.not(column, operator, value); return query; },
      lte: (column: string, value: unknown) => { mocks.lte(column, value); return query; },
      order: () => query, limit: () => query, contains: () => query, gte: () => query,
      maybeSingle: async () => ({ data: mocks.article, error: null }),
      then: (resolve: (value: unknown) => unknown) => Promise.resolve(resolve({ data: mocks.list, error: null })),
    };
    return query;
  });
});
afterEach(() => vi.unstubAllEnvs());

describe("anonymous machine article paywall boundary", () => {
  it.each(["0", "1"])("returns only a labeled recap teaser with rollout flag %s", async (flag) => {
    vi.stubEnv("NEXT_PUBLIC_MEETING_RECAPS_ENABLED", flag);
    const article = await getArticleBySlug(tenant(), "limerick-meeting-recap");
    expect(article).toMatchObject({ access: "metered-preview", body: publicIntroduction.slice(0, 650) });
    expect(article!.body).toHaveLength(650);
    expect(article!.accessNotice).toMatch(/metered.*subscription/);
    const payload = JSON.stringify(article);
    for (const secret of [terminalSecret, laterBlockSecret, legacySecret, "private.invalid", "Private image caption"]) expect(payload).not.toContain(secret);
    expect(article!.url).toBe("https://www.springford.press/article/limerick-meeting-recap");
  });
  it("uses a bounded legacy teaser when content blocks do not exist", async () => {
    mocks.article = fixture({ content_blocks: null, content: publicIntroduction + legacySecret });
    const article = await getArticleBySlug(tenant(), "limerick-meeting-recap");
    expect(article!.body).toHaveLength(650);
    expect(JSON.stringify(article)).not.toContain(legacySecret);
    expect(article!.access).toBe("metered-preview");
  });
  it("also protects legacy rows identified by their singular recap section", async () => {
    mocks.article = fixture({ sections: null, section: "meeting-recaps" });
    const article = await getArticleBySlug(tenant(), "limerick-meeting-recap");
    expect(article!.access).toBe("metered-preview");
    expect(JSON.stringify(article)).not.toContain(terminalSecret);
  });
  it("preserves complete ordinary reporting and its image markdown", async () => {
    mocks.article = fixture({ sections: ["limerick"] });
    const article = await getArticleBySlug(tenant(), "limerick-meeting-recap");
    expect(article).toMatchObject({ access: "public", accessNotice: null });
    expect(article!.body.length).toBeGreaterThan(650);
    expect(article!.body).toContain(terminalSecret);
    expect(article!.body).toContain(laterBlockSecret);
    expect(article!.body).toContain("![Private image caption](https://private.invalid/paid-image)");
  });
  it("bounds recap excerpts too and does not serialize unlisted body fields in summaries", async () => {
    mocks.article = fixture({ excerpt: publicIntroduction + terminalSecret });
    mocks.list = [mocks.article];
    const summaries = await getLatestArticles(tenant());
    expect(summaries[0].excerpt).toHaveLength(650);
    expect(summaries[0]).not.toHaveProperty("content");
    expect(summaries[0]).not.toHaveProperty("content_blocks");
    const payload = JSON.stringify(summaries);
    for (const secret of [terminalSecret, laterBlockSecret, legacySecret]) expect(payload).not.toContain(secret);
  });
  it("retains tenant, public visibility and published-time restrictions", async () => {
    await getArticleBySlug(tenant(), "limerick-meeting-recap");
    expect(mocks.eq).toHaveBeenCalledWith("tenant_id", mocks.tenant.id);
    expect(mocks.eq).toHaveBeenCalledWith("status", "published");
    expect(mocks.eq).toHaveBeenCalledWith("visibility", "public");
    expect(mocks.not).toHaveBeenCalledWith("published_at", "is", null);
    expect(mocks.lte).toHaveBeenCalledWith("published_at", expect.any(String));
    mocks.article = null;
    expect(await getArticleBySlug(tenant(), "missing-or-private")).toBeNull();
  });
});

describe("public MCP get_article and llms access descriptions", () => {
  it("never places terminal paid text in the serialized get_article tool output", async () => {
    vi.stubEnv("NEXT_PUBLIC_MEETING_RECAPS_ENABLED", "0");
    const response = await machinePost(new NextRequest("https://www.springford.press/api/mcp", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tool: "get_article", arguments: { slug: "limerick-meeting-recap" } }),
    }));
    const payload = JSON.stringify(await response.json());
    expect(payload).toContain("Meeting Recaps preview");
    expect(payload).toContain("metered");
    expect(payload).toContain("https://www.springford.press/article/limerick-meeting-recap");
    for (const secret of [terminalSecret, laterBlockSecret, legacySecret, "private.invalid"]) expect(payload).not.toContain(secret);
  });
  it("keeps the ordinary free article’s complete text in the same tool", async () => {
    mocks.article = fixture({ sections: ["limerick"] });
    const response = await machinePost(new NextRequest("https://www.springford.press/api/mcp", {
      method: "POST", body: JSON.stringify({ tool: "get_article", arguments: { slug: "limerick-meeting-recap" } }),
    }));
    expect(JSON.stringify(await response.json())).toContain(terminalSecret);
  });
  it("describes recap previews and the paid reader path in llms.txt", async () => {
    const response = await llmsGet();
    const text = await response.text();
    expect(text).toContain("Meeting Recaps return a short metered preview");
    expect(text).toContain("never\n  the full recap");
    expect(text).toContain("sign in with a subscription");
  });
});
