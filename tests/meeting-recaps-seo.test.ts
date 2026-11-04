import { describe, expect, it } from "vitest";
import { articleStructuredData } from "../lib/seo/articleStructuredData";
import { getOptimizedOgImageUrl } from "../lib/seo/ogImage";
import { serializeJsonLd } from "../lib/seo/serializeJsonLd";
import type { Article, TenantRow } from "../lib/types/database";
import { recapPreview } from "../lib/meeting-recaps/shared";

const tenant = {
  name: "Spring-Ford Press",
  domain: "springford.press",
  section_config: null,
} as TenantRow;
const article = {
  title: "Limerick meeting recap",
  slug: "limerick-meeting-recap",
  meta_description: null,
  excerpt: "The public introduction to this recap.",
  image_url: "/api/meeting-recaps/thumbnail?town=Limerick&date=2026-10-17&style=minimal",
  published_at: "2026-10-17T10:00:00Z",
  updated_at: "2026-10-17T12:00:00Z",
  author_name: "Editorial Team",
  sections: ["meeting-recaps", "limerick"],
  content: "PRIVATE BODY MUST NOT LEAK",
  content_blocks: [{ id: "secret", type: "text", content: "PRIVATE BLOCK MUST NOT LEAK", order: 0 }],
} as Article;

describe("Meeting Recaps public search metadata", () => {
  it("uses the first ordered text block for the public introduction without mutating stored order", () => {
    const unordered: Article = { ...article, content_blocks: [
      { id: "paid", type: "text", order: 2, content: "PRIVATE LATER PARAGRAPH" },
      { id: "intro", type: "text", order: 0, content: "Public introduction." },
    ] };
    const preview = recapPreview(unordered);
    expect(preview.content).toBe("Public introduction.");
    expect(JSON.stringify(preview)).not.toContain("PRIVATE LATER PARAGRAPH");
    expect(unordered.content_blocks?.[0].id).toBe("paid");
  });
  it("marks metered recaps as paid content regardless of an individual reader's allowance", () => {
    const { newsArticle } = articleStructuredData(article, tenant);
    expect(newsArticle.isAccessibleForFree).toBe(false);
    expect(newsArticle.hasPart).toEqual({
      "@type": "WebPageElement",
      isAccessibleForFree: false,
      cssSelector: ".meeting-recap-body",
    });
    expect(newsArticle.image).toEqual([
      "https://www.springford.press/api/meeting-recaps/social-image?town=Limerick&date=2026-10-17&style=minimal",
    ]);
    const json = serializeJsonLd(newsArticle);
    expect(json).not.toContain("PRIVATE BODY");
    expect(json).not.toContain("PRIVATE BLOCK");
    expect(json).not.toContain("articleBody");
  });

  it("preserves free news metadata and syndicated canonical URLs", () => {
    const { newsArticle, breadcrumb } = articleStructuredData({
      ...article,
      sections: ["limerick"],
      canonical_url: "https://www.phoenixville.press/article/original",
      image_url: "https://example.supabase.co/storage/v1/object/public/article-images/news.jpg",
    }, tenant);
    expect(newsArticle.isAccessibleForFree).toBe(true);
    expect(newsArticle).not.toHaveProperty("hasPart");
    expect(newsArticle.mainEntityOfPage["@id"]).toBe("https://www.phoenixville.press/article/original");
    expect(newsArticle.description).toBe(article.excerpt);
    expect(newsArticle.datePublished).toBe("2026-10-17T10:00:00.000Z");
    expect(newsArticle.dateModified).toBe("2026-10-17T12:00:00.000Z");
    expect(newsArticle.image[0]).toContain("/storage/v1/render/image/public/article-images/news.jpg?width=1200&height=630");
    expect(breadcrumb.itemListElement[1].item).toBe("https://www.springford.press/article/limerick-meeting-recap");
  });

  it("keeps unrelated images unchanged and safely encodes recap town names", () => {
    expect(getOptimizedOgImageUrl("https://images.example/photo.jpg")).toBe("https://images.example/photo.jpg");
    expect(getOptimizedOgImageUrl("/existing.jpg")).toBe("/existing.jpg");
    expect(getOptimizedOgImageUrl(null)).toBeNull();
    const converted = getOptimizedOgImageUrl("https://www.springford.press/api/meeting-recaps/thumbnail?town=Caf%C3%A9+%26+Town&date=2026-10-17");
    expect(new URL(converted!).pathname).toBe("/api/meeting-recaps/social-image");
    expect(new URL(converted!).searchParams.get("town")).toBe("Café & Town");
  });
});
