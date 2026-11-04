import type { Article, ArticleVisibility } from "@/lib/types/database";
export const RECAP_SECTION = "meeting-recaps";
/** Only the two approved publications participate; the short alias is local demo data. */
export const supportsMeetingRecaps = (tenantSlug: string | null | undefined) =>
  tenantSlug === "spring-ford" || tenantSlug === "phoenixville-press" || tenantSlug === "phoenixville";
/** Without a tenant argument this checks only the shared deployment flag. */
export const recapsEnabled = (tenantSlug?: string) =>
  process.env.NEXT_PUBLIC_MEETING_RECAPS_ENABLED === "1" &&
  (tenantSlug === undefined || supportsMeetingRecaps(tenantSlug));

export function articleVisibilityForPublication(visibility: ArticleVisibility, tenantSlug: string): ArticleVisibility {
  return recapsEnabled(tenantSlug) && visibility !== "admin_only" ? "public" : visibility;
}
export const isMeetingRecap = (article: Pick<Article, "sections">) =>
  article.sections?.includes(RECAP_SECTION) === true;
export type RecapSettings = {
  id: string;
  monthly_price_cents: number;
  free_recaps: number;
  report_email: string;
  disclaimer: string;
  enabled: boolean;
  articles_free: boolean;
  version: number;
  billing_livemode: boolean;
  stripe_product_id: string | null;
  stripe_price_id: string | null;
};
export type RecapAccess = {
  article: Article;
  mode: "free" | "locked" | "subscriber" | "staff";
  used: number;
  remaining: number;
  settings: RecapSettings;
  signedIn: boolean;
};
export function recapPreview(article: Article): Article {
  const text = (
    [...(article.content_blocks || [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).find((b) => b.type === "text")?.content ||
    article.content ||
    ""
  ).slice(0, 650);
  return {
    ...article,
    content: text,
    content_blocks: [
      { id: "recap-preview", type: "text", content: text, order: 0 },
    ],
  };
}
export const formatRecapPrice = (cents: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(
    cents / 100,
  );
export function thumbnailUrl(town: string, date: string) {
  return (
    "/api/meeting-recaps/thumbnail?" +
    new URLSearchParams({ town, date, style: "minimal" })
  );
}
