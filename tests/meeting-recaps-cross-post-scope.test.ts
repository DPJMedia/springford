import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  recap: true, superAdmin: true, insert: vi.fn(), tenantReads: vi.fn(),
}));
const ids = { source: "article-source", sf: "tenant-springford", pv: "tenant-phoenixville", pottstown: "tenant-pottstown" };
vi.mock("@/lib/api/requireTenantAdmin", () => ({ requireTenantAdmin: async () => ({ ok: true }) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({
  auth: { getUser: async () => ({ data: { user: { id: "editor" } } }) },
  from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { is_admin: true, is_super_admin: mocks.superAdmin } }) }) }) }),
}) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: (table: string) => {
  const filters: Record<string, unknown> = {};
  let columns = "";
  const rows = () => {
    if (table === "tenant_memberships") return [{ tenant_id: "tenant-phoenixville" }, { tenant_id: "tenant-pottstown" }];
    if (table === "tenants") {
      mocks.tenantReads(columns);
      return [{ id: "tenant-springford", slug: "spring-ford" }, { id: "tenant-phoenixville", slug: "phoenixville-press" }, { id: "tenant-pottstown", slug: "pottstown" }];
    }
    return [];
  };
  const query = {
    select: (value: string) => { columns = value; return query; },
    eq: (key: string, value: unknown) => { filters[key] = value; return query; },
    in: () => query,
    maybeSingle: async () => ({ data: table === "tenants" ? { domain: "springford.press" } : filters.id === "article-source" ? {
      id: "article-source", tenant_id: "tenant-springford", slug: "local-story", title: "Local story", status: "published",
      sections: mocks.recap ? ["meeting-recaps", "limerick"] : ["limerick"], recap_group_id: mocks.recap ? "recap-group" : null,
      content: "The article body", canonical_url: null,
    } : null, error: null }),
    insert: (row: unknown) => mocks.insert(row),
    then: (resolve: (value: unknown) => unknown) => Promise.resolve(resolve({ data: rows(), error: null })),
  };
  return query;
} }) }));
import { POST } from "../app/api/admin/articles/cross-post/route";
const request = () => new Request("https://www.springford.press/api/admin/articles/cross-post", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sourceArticleId: ids.source, targetTenantIds: [ids.pv, ids.pottstown] }) });
beforeEach(() => { vi.clearAllMocks(); mocks.recap = true; mocks.superAdmin = true; mocks.insert.mockResolvedValue({ error: null }); });
afterEach(() => vi.unstubAllEnvs());

describe("recap-only cross-publication boundaries", () => {
  it.each([true, false])("prevents a recap copy on Pottstown for super-admin=%s", async (superAdmin) => {
    mocks.superAdmin = superAdmin;
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ results: [
      { tenantId: ids.pv, status: "created" }, { tenantId: ids.pottstown, status: "unsupported_recap_publication" },
    ] });
    expect(mocks.insert).toHaveBeenCalledTimes(1);
    expect(mocks.insert).toHaveBeenCalledWith(expect.objectContaining({ tenant_id: ids.pv, recap_group_id: "recap-group", sections: ["meeting-recaps", "limerick"] }));
  });
  it.each([true, false])("preserves ordinary article cross-posting to Pottstown for super-admin=%s", async (superAdmin) => {
    mocks.superAdmin = superAdmin;
    mocks.recap = false;
    const response = await POST(request());
    expect(await response.json()).toMatchObject({ results: [
      { tenantId: ids.pv, status: "created" }, { tenantId: ids.pottstown, status: "created" },
    ] });
    expect(mocks.insert).toHaveBeenCalledTimes(2);
    expect(mocks.insert).toHaveBeenCalledWith(expect.objectContaining({ tenant_id: ids.pottstown, sections: ["limerick"] }));
    if (!superAdmin) expect(mocks.tenantReads).not.toHaveBeenCalled();
  });
});
