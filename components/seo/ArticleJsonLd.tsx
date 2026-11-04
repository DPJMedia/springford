import { serializeJsonLd } from "@/lib/seo/serializeJsonLd";
import { articleStructuredData } from "@/lib/seo/articleStructuredData";
import type { Article, TenantRow } from "@/lib/types/database";

/** Public NewsArticle and breadcrumb data; subscriber bodies are never embedded. */
export function ArticleJsonLd({ article, tenant }: { article: Article; tenant: TenantRow }) {
  const { newsArticle, breadcrumb } = articleStructuredData(article, tenant);
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(newsArticle) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(breadcrumb) }}
      />
    </>
  );
}
