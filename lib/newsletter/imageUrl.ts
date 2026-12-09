import { getOptimizedOgImageUrl } from "@/lib/seo/ogImage";

/** Email clients have no website origin and need raster recap images. */
export function newsletterImageUrl(
  rawUrl: string | null | undefined,
  siteUrl: string,
): string | undefined {
  if (!rawUrl?.trim()) return undefined;
  try {
    const url = new URL(rawUrl.trim(), `${new URL(siteUrl).origin}/`);
    if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
    if (url.pathname === "/api/meeting-recaps/thumbnail") {
      return getOptimizedOgImageUrl(url.href) ?? undefined;
    }
    // Keep ordinary photos as-is; social crops are not appropriate for all emails.
    return url.href;
  } catch {
    return undefined;
  }
}
