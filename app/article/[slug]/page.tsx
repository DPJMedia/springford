import { createClient } from "@/lib/supabase/server";
import { ArticleJsonLd } from "@/components/seo/ArticleJsonLd";
import { MeetingRecapReader } from "@/components/meeting-recaps/MeetingRecapReader";
import { isMeetingRecap, recapsEnabled, recapPreview } from "@/lib/meeting-recaps/shared";
import { ArticleContent } from "./ArticleContent";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import {
  canReadFullArticleContent,
  normalizeVisibility,
} from "@/lib/articles/visibilityAccess";
import { getSiteConfig } from "@/lib/seo/site";
import {
  getOptimizedOgImageUrl,
  OG_IMAGE_WIDTH,
  OG_IMAGE_HEIGHT,
} from "@/lib/seo/ogImage";
import { loadTenantForPage } from "@/lib/tenant/loadTenantForPage";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const tenant = await loadTenantForPage();
  const { siteUrl, siteName } = getSiteConfig(tenant);
  const supabase = await createClient();

  const { data: article } = await supabase
    .from("article_previews")
    .select(
      "title, meta_title, meta_description, excerpt, image_url, slug, published_at, updated_at, canonical_url"
    )
    .eq("slug", slug)
    .eq("tenant_id", tenant.id)
    .eq("status", "published")
    .lte("published_at", new Date().toISOString())
    .single();

  if (!article) {
    return {
      title: `Article Not Found | ${siteName}`,
      description: "The article you're looking for could not be found.",
    };
  }

  const title = article.meta_title || article.title;
  const description = article.meta_description || article.excerpt || article.title;

  const origin = new URL(siteUrl).origin;

  let imageUrl: string;
  if (article.image_url) {
    let absoluteImageUrl: string;
    if (article.image_url.startsWith("http://") || article.image_url.startsWith("https://")) {
      absoluteImageUrl = article.image_url;
    } else if (article.image_url.startsWith("/")) {
      absoluteImageUrl = `${origin}${article.image_url}`;
    } else {
      absoluteImageUrl = `${origin}/${article.image_url}`;
    }
    // Route through Supabase's image render endpoint so Facebook gets a 1200×630
    // ~200 KB JPEG instead of a 2-5 MB camera photo (which FB's scraper often
    // refuses, leaving the share with no preview image).
    imageUrl = getOptimizedOgImageUrl(absoluteImageUrl) ?? absoluteImageUrl;
  } else {
    imageUrl = `${origin}/springford-press-logo.svg`;
  }

  const articleUrl = `${siteUrl}/article/${article.slug}`;
  // Syndicated copies point at the original; originals are self-canonical.
  const canonicalUrl = article.canonical_url || articleUrl;
  const publishedTime = article.published_at
    ? new Date(article.published_at).toISOString()
    : undefined;
  const modifiedTime = article.updated_at
    ? new Date(article.updated_at).toISOString()
    : publishedTime;

  return {
    title: `${title} | ${siteName}`,
    description,
    alternates: {
      canonical: canonicalUrl,
    },
    openGraph: {
      title,
      description,
      url: canonicalUrl,
      siteName,
      images: [
        {
          url: imageUrl,
          width: OG_IMAGE_WIDTH,
          height: OG_IMAGE_HEIGHT,
          alt: title,
        },
      ],
      locale: "en_US",
      type: "article",
      publishedTime,
      modifiedTime,
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [imageUrl],
    },
  };
}

export default async function ArticlePage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const tenant = await loadTenantForPage();
  const supabase = await createClient();

  const { data: article, error } = await (await import("@/lib/supabase/admin")).createAdminClient()
    .from("articles")
    .select("*")
    .eq("slug", slug)
    .eq("tenant_id", tenant.id)
    .eq("status", "published")
    .lte("published_at", new Date().toISOString())
    .single();

  if (error || !article) {
    notFound();
  }

  const visibility = normalizeVisibility(article.visibility);
  const {
    data: { user },
  } = await supabase.auth.getUser();

  let newsletterSubscribed = false;
  let isAdminUser = false;
  if (user) {
    const { data: profile } = await supabase
      .from("user_profiles")
      .select("newsletter_subscribed, is_admin, is_super_admin")
      .eq("id", user.id)
      .single();
    const { data: subscription } = await supabase.from("tenant_newsletter_subscriptions")
      .select("subscribed").eq("user_id", user.id).eq("tenant_id", tenant.id).maybeSingle();
    newsletterSubscribed = subscription?.subscribed === true;
    const { data: membership } = await supabase.from("tenant_memberships").select("role")
      .eq("user_id", user.id).eq("tenant_id", tenant.id).maybeSingle();
    isAdminUser = !!profile?.is_super_admin || ["admin", "editor"].includes(membership?.role ?? "");
  }

  if (visibility === "admin_only" && !isAdminUser) notFound();

  if (isMeetingRecap(article)) {
    if (!recapsEnabled(tenant.slug)) notFound();
    const preview = recapPreview(article);
    return <><ArticleJsonLd article={preview} tenant={tenant} /><MeetingRecapReader article={preview} /></>;
  }

  const canReadFull = recapsEnabled(tenant.slug) || canReadFullArticleContent(visibility, {
    newsletterSubscribed,
    isAdmin: isAdminUser,
  });

  /** Subscriber-only: show paywall when not subscribed. Subscribers (and full access) get normal body below. */
  const subscriberArticlePaywall =
    visibility === "newsletter_subscribers" && !canReadFull;

  const articleForClient = canReadFull ? article : { ...article, content: "", content_blocks: [] };

  return (
    <>
      <ArticleJsonLd article={articleForClient} tenant={tenant} />
      <ArticleContent
        initialArticle={articleForClient}
        slug={slug}
        subscriberArticlePaywall={subscriberArticlePaywall}
      />
    </>
  );
}
