import { describe, expect, it } from "vitest";
import { buildEmailHtml, type ArticleLayout, type NewsletterBlock } from "../lib/newsletter/buildEmailHtml";
import { newsletterImageUrl } from "../lib/newsletter/imageUrl";

const branding = {
  siteUrl: "https://www.springford.press",
  siteName: "Spring-Ford Press",
  termsUrl: "https://www.springford.press/terms-of-service",
  privacyUrl: "https://www.springford.press/privacy-policy",
  contactUrl: "https://www.springford.press/contact",
};
const thumbnail = "/api/meeting-recaps/thumbnail?town=Limerick%20Township&date=2026-12-01&style=minimal";
const raster = "https://www.springford.press/api/meeting-recaps/social-image?town=Limerick%20Township&date=2026-12-01&style=minimal";
const article: NewsletterBlock = {
  id: "recap", type: "article", articleTitle: "Limerick Township Board of Supervisors: December 1, 2026",
  articleSlug: "limerick-township-board-of-supervisors-december-1-2026",
  articleImageUrl: thumbnail, articleSection: "meeting-recaps",
};

describe("newsletter image compatibility", () => {
  it.each<ArticleLayout>(["stack", "2-col", "3-col", "2x2"])("renders absolute PNG recap images in %s emails", (layout) => {
    const blocks = [article, { ...article, id: "recap-2" }];
    const before = structuredClone(blocks);
    const html = buildEmailHtml(blocks, "Meeting recaps", branding, "", undefined, layout);
    const images = [...html.matchAll(/<img\b[^>]*src="([^"]+)"/g)].map((match) => match[1].replaceAll("&amp;", "&"));
    expect(images).toEqual([raster, raster]);
    expect(html).not.toContain("/api/meeting-recaps/thumbnail");
    expect(blocks).toEqual(before);
  });

  it("converts legacy absolute SVG thumbnail URLs and preserves town/date values", () => {
    const result = newsletterImageUrl("https://www.phoenixville.press/api/meeting-recaps/thumbnail?town=Caf%C3%A9+%26+Town&date=2026-12-01", branding.siteUrl)!;
    const url = new URL(result);
    expect(url.origin).toBe("https://www.phoenixville.press");
    expect(url.pathname).toBe("/api/meeting-recaps/social-image");
    expect(url.searchParams.get("town")).toBe("Café & Town");
    expect(url.searchParams.get("date")).toBe("2026-12-01");
  });

  it("resolves relative images using the publication's domain", () => {
    expect(newsletterImageUrl(thumbnail, "https://www.pottstown.press")).toBe(raster.replace("springford", "pottstown"));
    expect(newsletterImageUrl("images/photo.jpg", branding.siteUrl)).toBe("https://www.springford.press/images/photo.jpg");
    expect(newsletterImageUrl("//images.example/photo.jpg", branding.siteUrl)).toBe("https://images.example/photo.jpg");
  });

  it("keeps existing public photos and raster recap images unchanged", () => {
    const photo = "https://example.supabase.co/storage/v1/object/public/article-images/photo.jpg";
    expect(newsletterImageUrl(photo, branding.siteUrl)).toBe(photo);
    expect(newsletterImageUrl(raster, branding.siteUrl)).toBe(raster);
  });

  it("also fixes standalone image and advertisement blocks", () => {
    const blocks: NewsletterBlock[] = [
      { id: "image", type: "image", imageUrl: thumbnail },
      { id: "ad", type: "advertisement", adImageUrl: "/ads/local.jpg" },
    ];
    const html = buildEmailHtml(blocks, "Newsletter", branding);
    expect(html).toContain(raster.replaceAll("&", "&amp;"));
    expect(html).toContain('src="https://www.springford.press/ads/local.jpg"');
  });

  it.each([undefined, null, "", "   ", "data:image/svg+xml,test", "javascript:alert(1)", "https://["])("omits unusable image sources (%s)", (source) => {
    expect(newsletterImageUrl(source, branding.siteUrl)).toBeUndefined();
  });
});
