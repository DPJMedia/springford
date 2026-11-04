import type { Article, TenantRow } from "@/lib/types/database";
import { isMeetingRecap } from "@/lib/meeting-recaps/shared";
import { getSiteConfig } from "./site";
import { getOptimizedOgImageUrl } from "./ogImage";

/** Public metadata only. The article body must never be copied into JSON-LD. */
export function articleStructuredData(article: Article, tenant: TenantRow) {
  const { siteUrl, siteName } = getSiteConfig(tenant);
  const logoUrl = `${siteUrl}/springford-press-logo.svg`;
  const absoluteImage = article.image_url
    ? new URL(article.image_url, `${siteUrl}/`).href
    : logoUrl;
  const pageUrl = `${siteUrl}/article/${article.slug}`;
  const canonicalUrl = article.canonical_url || pageUrl;
  const isoPublished = article.published_at
    ? new Date(article.published_at).toISOString()
    : undefined;
  const isoModified = article.updated_at
    ? new Date(article.updated_at).toISOString()
    : isoPublished;
  const metered = isMeetingRecap(article);

  return {
    newsArticle: {
      "@context": "https://schema.org",
      "@type": "NewsArticle",
      headline: article.title,
      description:
        (article.meta_description || article.excerpt || article.title).slice(0, 500) || undefined,
      image: [getOptimizedOgImageUrl(absoluteImage) ?? absoluteImage],
      datePublished: isoPublished,
      dateModified: isoModified,
      author: { "@type": "Person", name: article.author_name || siteName },
      publisher: {
        "@type": "Organization",
        name: siteName,
        logo: { "@type": "ImageObject", url: logoUrl },
      },
      mainEntityOfPage: { "@type": "WebPage", "@id": canonicalUrl },
      isAccessibleForFree: !metered,
      ...(metered
        ? {
            hasPart: {
              "@type": "WebPageElement",
              isAccessibleForFree: false,
              cssSelector: ".meeting-recap-body",
            },
          }
        : {}),
    },
    breadcrumb: {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: siteUrl },
        { "@type": "ListItem", position: 2, name: article.title, item: pageUrl },
      ],
    },
  };
}
