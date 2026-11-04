"use client";

import { useState, useEffect, use } from "react";
import { createClient } from "@/lib/supabase/client";
import { useRouter, useSearchParams } from "next/navigation";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminPageLayout } from "@/components/admin/AdminPageLayout";
import type { Article, ArticleVisibility } from "@/lib/types/database";
import { ArticleVisibilitySelector } from "@/components/ArticleVisibilitySelector";
import { BlockEditor, ContentBlock } from "@/components/BlockEditor";
import { RecapFields } from "@/components/meeting-recaps/RecapFields";
import { recapsEnabled, thumbnailUrl, articleVisibilityForPublication } from "@/lib/meeting-recaps/shared";
import { SectionSelector } from "@/components/SectionSelector";
import { CategorySelector } from "@/components/CategorySelector";
import { Tooltip } from "@/components/Tooltip";
import { DateTimePicker } from "@/components/DateTimePicker";
import { AuthorPicker } from "@/components/AuthorPicker";
import { CrossPostSelector } from "@/components/CrossPostSelector";
import { TagSelector } from "@/components/TagSelector";
import { ArticlePreviewModal } from "@/components/admin/ArticlePreviewModal";
import { useTenant } from "@/lib/tenant/TenantProvider";
import {
  normalizeArticleBodyTextForMarkdown,
  normalizeContentBlocksTextForEditor,
} from "@/lib/article/normalizeArticleBodyText";

export default function EditArticlePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [article, setArticle] = useState<Article | null>(null);
  const { id: tenantId, slug: tenantSlug } = useTenant();
  const [title, setTitle] = useState("");
  const [subtitle, setSubtitle] = useState("");
  const [excerpt, setExcerpt] = useState("");
  const [contentBlocks, setContentBlocks] = useState<ContentBlock[]>([]);
  const [sections, setSections] = useState<string[]>([]);
  const [meetingTown, setMeetingTown] = useState("");
  const [meetingDate, setMeetingDate] = useState("");
  const isRecap = recapsEnabled(tenantSlug) && sections.includes("meeting-recaps");
  const [category, setCategory] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  
  // Featured Image
  const [useFeaturedImage, setUseFeaturedImage] = useState(false);
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [currentImageUrl, setCurrentImageUrl] = useState<string | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [imageCaption, setImageCaption] = useState("");
  const [imageCredit, setImageCredit] = useState("");
  
  // SEO & Options
  const [metaTitle, setMetaTitle] = useState("");
  const [metaDescription, setMetaDescription] = useState("");
  const [isFeatured, setIsFeatured] = useState(false);
  const [isBreaking, setIsBreaking] = useState(false);
  const [breakingNewsDuration, setBreakingNewsDuration] = useState(24);
  const [allowComments, setAllowComments] = useState(true);
  const [isAdvertisement, setIsAdvertisement] = useState(false);
  const [sponsorUrl, setSponsorUrl] = useState("");
  const [aiAssisted, setAiAssisted] = useState(false);
  const [visibility, setVisibility] = useState<ArticleVisibility>("public");
  const [scheduledFor, setScheduledFor] = useState("");
  
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [authorName, setAuthorName] = useState("");
  const [primaryAuthorId, setPrimaryAuthorId] = useState<string | null>(null);
  const [poweredByDiffuse, setPoweredByDiffuse] = useState(false);
  const [coAuthorName, setCoAuthorName] = useState("");
  const [coAuthorId, setCoAuthorId] = useState<string | null>(null);
  const [showCoAuthor, setShowCoAuthor] = useState(false);
  const [aiFactCheckerId, setAiFactCheckerId] = useState<string | null>(null);
  const [aiFactCheckerName, setAiFactCheckerName] = useState("");
  const [crossPostTenantIds, setCrossPostTenantIds] = useState<string[]>([]);
  const router = useRouter();
  const searchParams = useSearchParams();
  const supabase = createClient();

  useEffect(() => {
    checkAdminAndLoad();
  }, [id, tenantId]);

  async function checkAdminAndLoad() {
    const { data: { user } } = await supabase.auth.getUser();
    
    if (!user) {
      router.push("/login");
      return;
    }

    const { data: profile } = await supabase
      .from("user_profiles")
      .select("is_admin, is_super_admin")
      .eq("id", user.id)
      .single();

    if (!profile?.is_admin && !profile?.is_super_admin) {
      router.push("/");
      return;
    }

    setIsAdmin(true);
    await loadArticle();
  }

  async function loadArticle() {
    try {
      const { data, error } = await supabase
        .from("articles")
        .select("*")
        .eq("id", id)
        .eq("tenant_id", tenantId)
        .single();

      if (error) throw error;
      if (!data) throw new Error("Article not found");

      setArticle(data);
      setTitle(data.title);
      setSubtitle(data.subtitle || "");
      setExcerpt(data.excerpt || "");
      
      // Load content blocks (with fallback to legacy content)
      if (data.content_blocks && Array.isArray(data.content_blocks) && data.content_blocks.length > 0) {
        setContentBlocks(
          normalizeContentBlocksTextForEditor(data.content_blocks as ContentBlock[]),
        );
      } else if (data.content) {
        // Convert legacy content to a single text block
        setContentBlocks([
          {
            id: "1",
            type: "text",
            content: normalizeArticleBodyTextForMarkdown(data.content),
            order: 0,
          },
        ]);
      } else {
        setContentBlocks([{ id: "1", type: "text", content: "", order: 0 }]);
      }

      setMeetingTown(data.meeting_town || "");
      setMeetingDate(data.meeting_date?.slice(0,10) || "");
      // Load sections (with fallback to legacy section)
      if (data.sections && Array.isArray(data.sections) && data.sections.length > 0) {
        setSections(data.sections);
      } else if (data.section) {
        setSections([data.section]);
      }

      setCategory(data.category || "");
      setTags(data.tags || []);
      
      setUseFeaturedImage(data.use_featured_image ?? (!!data.image_url));
      setCurrentImageUrl(data.image_url || null);
      setImageCaption(data.image_caption || "");
      setImageCredit(data.image_credit || "");
      
      setMetaTitle(data.meta_title || "");
      setMetaDescription(data.meta_description || "");
      const authorName = data.author_name || "";
      setAuthorName(authorName);
      setPrimaryAuthorId(data.primary_author_id ?? null);
      setCoAuthorId(data.co_author_id ?? null);
      
      // Check if this article was imported from DiffuseAI
      const fromDiffuse = searchParams.get('fromDiffuse') === 'true';
      
      // Auto-check if author is "Powered by diffuse.ai" OR if coming from DiffuseAI import
      if (authorName === "Powered by diffuse.ai" || fromDiffuse) {
        setPoweredByDiffuse(true);
        if (fromDiffuse && authorName !== "Powered by diffuse.ai") {
          setAuthorName("Powered by diffuse.ai");
        }
      }
      
      // Check for co-author in author_name (split by " & ")
      if (authorName.includes(" & ")) {
        const [mainAuthor, coAuthor] = authorName.split(" & ");
        setAuthorName(mainAuthor);
        setCoAuthorName(coAuthor);
        setShowCoAuthor(true);
      }
      
      setIsFeatured(data.is_featured);
      setIsBreaking(data.is_breaking);
      setIsAdvertisement(data.is_advertisement ?? false);
      setSponsorUrl(data.sponsor_url ?? "");
      setAiAssisted(data.ai_assisted ?? false);
      setAiFactCheckerId(data.ai_fact_checker_id ?? null);
      if (data.ai_fact_checker_id) {
        const { data: fc } = await supabase
          .from("authors")
          .select("name")
          .eq("id", data.ai_fact_checker_id)
          .maybeSingle();
        if (fc?.name) setAiFactCheckerName(fc.name);
      }
      const vis = data.visibility;
      setVisibility(
        vis === "newsletter_subscribers" || vis === "admin_only" ? vis : "public"
      );
      setBreakingNewsDuration(data.breaking_news_duration || 24);
      setAllowComments(data.allow_comments);
      
      if (data.scheduled_for) {
        const schedDate = new Date(data.scheduled_for);
        const localDateTime = new Date(schedDate.getTime() - (schedDate.getTimezoneOffset() * 60000))
          .toISOString()
          .slice(0, 16);
        setScheduledFor(localDateTime);
      }
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  function handleImageChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) {
      setImageFile(file);
      const reader = new FileReader();
      reader.onloadend = () => {
        setImagePreview(reader.result as string);
      };
      reader.readAsDataURL(file);
    }
  }

  function removeImage() {
    setImageFile(null);
    setCurrentImageUrl(null);
    setImagePreview(null);
    setImageCaption("");
    setImageCredit("");
  }

  function generateSlug(title: string): string {
    return title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .substring(0, 100);
  }

  async function handleUpdate(action: "draft" | "publish" | "schedule") {
    if (!title.trim()) {
      setError("Please enter a title");
      return;
    }

    if (contentBlocks.length === 0 || !contentBlocks[0].content?.trim()) {
      setError("Please add some content");
      return;
    }

    if (sections.includes("meeting-recaps") && !recapsEnabled(tenantSlug)) {
      setError("Meeting Recaps is available on Spring-Ford Press and Phoenixville Press.");
      return;
    }
    if (isRecap && (!meetingTown.trim() || !meetingDate)) {
      setError("Choose the meeting town and date for the automatic recap thumbnail.");
      return;
    }
    if (sections.length === 0) {
      setError("Please select at least one section");
      return;
    }

    if (action === "schedule" && !scheduledFor) {
      setError("Please select a date and time for scheduling");
      return;
    }

    if (aiAssisted && !aiFactCheckerId) {
      setError(
        'Select the author who fact-checked this AI-assisted article. It must be a real author, not "Powered by diffuse.ai".',
      );
      return;
    }

    setSaving(true);
    setError(null);

    try {
      const {data: {user}} = await supabase.auth.getUser();
      if (!user) throw new Error("Not authenticated");

      let imageUrl = currentImageUrl;

      // Upload new featured image if provided
      if (!isRecap && useFeaturedImage && imageFile) {
        const fileExt = imageFile.name.split(".").pop();
        const fileName = `${Date.now()}-${Math.random().toString(36).substring(7)}.${fileExt}`;

        const { error: uploadError } = await supabase.storage
          .from("article-images")
          .upload(fileName, imageFile);

        if (uploadError) throw uploadError;

        const {
          data: { publicUrl },
        } = supabase.storage.from("article-images").getPublicUrl(fileName);
        imageUrl = publicUrl;

        // Optionally delete old image
        if (currentImageUrl) {
          const oldFileName = currentImageUrl.split("/").pop();
          if (oldFileName) {
            await supabase.storage.from("article-images").remove([oldFileName]);
          }
        }
      } else if (!useFeaturedImage) {
        imageUrl = null;
      }

      const slug = generateSlug(title);
      const tagsArray = tags && tags.length > 0 ? tags : null;

      // Ensure status is one of the allowed values
      const currentStatus = article?.status;
      const validStatuses: ("draft" | "published" | "scheduled")[] = ["draft", "published", "scheduled"];
      const isValidStatus = currentStatus && validStatuses.includes(currentStatus as any);
      
      let status: "draft" | "published" | "scheduled" = (isValidStatus ? currentStatus : "draft") as "draft" | "published" | "scheduled";
      let publishedAt = article?.published_at || null;
      let scheduledTime = null;

      if (action === "publish") {
        status = "published";
        if (!publishedAt) {
          publishedAt = new Date().toISOString();
        }
      } else if (action === "schedule") {
        status = "scheduled";
        scheduledTime = new Date(scheduledFor).toISOString();
      } else if (action === "draft") {
        status = "draft";
      }

      // Generate legacy content from blocks
      const legacyContent = contentBlocks
        .map((block) => {
          if (block.type === "text") {
            return block.content || "";
          } else if (block.type === "video") {
            return `[Video: ${block.caption || "Article video"}]`;
          } else {
            return `[Image: ${block.caption || "Article image"}]`;
          }
        })
        .join("\n\n");

      const { error: updateError } = await supabase
        .from("articles")
        .update({
          title,
          slug,
          subtitle: subtitle || null,
          excerpt: excerpt || null,
          content: legacyContent, // Legacy
          content_blocks: contentBlocks, // New
          image_url: isRecap ? thumbnailUrl(meetingTown.trim(), meetingDate) : imageUrl,
          image_caption: !isRecap && useFeaturedImage ? imageCaption || null : null,
          image_credit: !isRecap && useFeaturedImage ? imageCredit || null : null,
          use_featured_image: isRecap || useFeaturedImage,
          updated_at: new Date().toISOString(),
          status,
          published_at: publishedAt,
          scheduled_for: scheduledTime,
          section: sections[0] || "general", // Legacy
          sections: sections, // New
          ...(recapsEnabled(tenantSlug) ? { meeting_town: isRecap ? meetingTown.trim() : null, meeting_date: isRecap ? meetingDate : null } : {}),
          category: category || null,
          tags: tagsArray,
          is_featured: isFeatured,
          is_breaking: isBreaking,
          breaking_news_duration: breakingNewsDuration,
          breaking_news_set_at: isBreaking && !article?.is_breaking ? new Date().toISOString() : (isBreaking ? article?.breaking_news_set_at : null),
          allow_comments: allowComments,
          is_advertisement: isAdvertisement,
          sponsor_url: isAdvertisement && sponsorUrl.trim() ? sponsorUrl.trim() : null,
          ai_assisted: aiAssisted,
          ai_fact_checker_id: aiAssisted ? aiFactCheckerId : null,
          visibility: articleVisibilityForPublication(visibility, tenantSlug),
          meta_title: metaTitle || null,
          meta_description: metaDescription || null,
          author_name: poweredByDiffuse 
            ? (showCoAuthor && coAuthorName ? `Powered by diffuse.ai & ${coAuthorName}` : "Powered by diffuse.ai")
            : (showCoAuthor && coAuthorName ? `${authorName} & ${coAuthorName}` : (authorName || null)),
          primary_author_id: poweredByDiffuse ? null : primaryAuthorId,
          co_author_id: showCoAuthor ? coAuthorId : null,
          updated_by: user.id,
        })
        .eq("id", id)
        .eq("tenant_id", tenantId);

      if (updateError) throw updateError;

      // Cross-post the same article to any other selected tenant sites.
      if (crossPostTenantIds.length > 0) {
        try {
          await fetch("/api/admin/articles/cross-post", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            credentials: "include",
            body: JSON.stringify({ sourceArticleId: id, targetTenantIds: crossPostTenantIds }),
          });
        } catch (e) {
          console.error("Cross-post failed (this article was still saved):", e);
        }
      }

      router.push("/admin/articles");
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <div className="text-center">
          <div className="mx-auto mb-4 h-8 w-8 animate-spin rounded-full border-4 border-solid border-[var(--admin-accent)] border-r-transparent" />
          <p className="text-sm text-[var(--admin-text-muted)]">Loading article…</p>
        </div>
      </div>
    );
  }

  if (!isAdmin || !article) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <p className="text-red-400">Article not found or access denied</p>
      </div>
    );
  }

  return (
    <>
      <AdminPageHeader
        title="Edit Article"
        description={`Last updated: ${new Date(article.updated_at).toLocaleString()}`}
        actions={
          <button
            type="button"
            onClick={() => setPreviewOpen(true)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border-2 border-[var(--admin-accent)] bg-[var(--admin-card-bg)] text-[var(--admin-accent)] text-sm font-semibold hover:bg-[var(--admin-accent)]/10 transition"
            title="See how this article will look to readers before publishing"
          >
            Preview article
          </button>
        }
      />
      <AdminPageLayout>

        {error && (
          <div className="bg-red-950/30 border border-red-800/50 text-red-400 rounded-lg p-4 mb-6">
            {error}
          </div>
        )}

        <form className="space-y-6">
          {/* Basic Info */}
          <div className="bg-[var(--admin-card-bg)] rounded-lg border border-[var(--admin-border)] p-6">
            <h2 className="text-xl font-semibold text-white mb-4">Basic Information</h2>
            
            <div className="space-y-4">
              {/* Author Selection */}
              <AuthorPicker
                authorId={primaryAuthorId}
                authorName={authorName}
                onChange={({ authorId, authorName: name }) => {
                  setPrimaryAuthorId(authorId);
                  setAuthorName(name);
                  if (poweredByDiffuse && name !== "Powered by diffuse.ai") {
                    setPoweredByDiffuse(false);
                  }
                }}
              />

              {/* Powered by diffuse.ai Checkbox */}
              <div className="flex items-center gap-3 p-4 bg-gradient-to-r from-[#ff9628]/5 to-[#c086fa]/5 border border-[#ff9628]/20 rounded-lg">
                <input
                  type="checkbox"
                  id="powered-by-diffuse"
                  checked={poweredByDiffuse}
                  onChange={(e) => {
                    setPoweredByDiffuse(e.target.checked);
                    if (e.target.checked) {
                      setAuthorName("Powered by diffuse.ai");
                      setPrimaryAuthorId(null);
                    }
                  }}
                  className="w-5 h-5 accent-[#ff9628] border-[var(--admin-border)] rounded focus:ring-[#ff9628] focus:ring-2 cursor-pointer"
                />
                <label 
                  htmlFor="powered-by-diffuse" 
                  className="text-sm font-semibold cursor-pointer select-none text-[var(--admin-text)]"
                  style={{ fontFamily: 'var(--font-space-grotesk)' }}
                >
                  Use &ldquo;Powered by diffuse<span className="text-[#ff9628]">.ai</span>&rdquo; as author
                </label>
              </div>

              {/* Co-Author Section */}
              {!showCoAuthor ? (
                <button
                  type="button"
                  onClick={() => setShowCoAuthor(true)}
                  className="flex items-center gap-2 text-sm font-semibold text-[var(--admin-accent)] hover:opacity-80 transition"
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                  </svg>
                  Add another author
                </button>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <label className="block text-sm font-semibold text-[var(--admin-text)]">
                      Co-Author
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setShowCoAuthor(false);
                        setCoAuthorName("");
                      }}
                      className="text-sm font-semibold text-red-400 hover:text-red-300 transition"
                    >
                      Remove
                    </button>
                  </div>
                  <AuthorPicker
                    authorId={coAuthorId}
                    authorName={coAuthorName}
                    onChange={({ authorId, authorName: name }) => {
                      setCoAuthorId(authorId);
                      setCoAuthorName(name);
                    }}
                    label="Co-Author"
                  />
                  <p className="text-xs text-[var(--admin-text-muted)]">
                    Both authors will be displayed with their profile pictures and an &ldquo;&amp;&rdquo; between their names.
                  </p>
                </div>
              )}

              {/* Is the article an advertisement? */}
              <div className="flex items-center gap-3 p-4 bg-[var(--admin-table-header-bg)] border border-[var(--admin-border)] rounded-lg">
                <input
                  type="checkbox"
                  id="is-advertisement"
                  checked={isAdvertisement}
                  onChange={(e) => setIsAdvertisement(e.target.checked)}
                  className="w-5 h-5 accent-[var(--admin-accent)] border-[var(--admin-border)] rounded focus:ring-[var(--admin-accent)] focus:ring-2 cursor-pointer"
                />
                <label htmlFor="is-advertisement" className="text-sm font-medium text-[var(--admin-text)] cursor-pointer">
                  Is the article an advertisement?
                </label>
                <Tooltip text="When checked, a subtle 'Advertisement' label will appear on this article in the feed and on the article page so readers know it's sponsored content." />
              </div>

              {/* Sponsor URL — only shown for advertisements; routes byline name to an external link in a new tab */}
              {isAdvertisement && (
                <div>
                  <label htmlFor="sponsor-url" className="text-sm font-semibold text-[var(--admin-text)] mb-2 flex items-center">
                    Sponsor URL
                    <Tooltip text="Optional external link for sponsored content. When set, the byline (author/sponsor name) on this article will open this URL in a new tab instead of the internal author page." />
                  </label>
                  <input
                    id="sponsor-url"
                    type="url"
                    value={sponsorUrl}
                    onChange={(e) => setSponsorUrl(e.target.value)}
                    className="w-full border border-[var(--admin-border)] bg-[var(--admin-table-header-bg)] text-[var(--admin-text)] rounded-md px-4 py-2 focus:outline-none focus:ring-1 focus:ring-[var(--admin-accent)] focus:border-[var(--admin-accent)]"
                    placeholder="https://example.com/sponsor"
                  />
                </div>
              )}

              {/* AI-assisted disclaimer */}
              <div className="flex items-center gap-3 p-4 bg-[var(--admin-table-header-bg)] border border-[var(--admin-border)] rounded-lg">
                <input
                  type="checkbox"
                  id="ai-assisted"
                  checked={aiAssisted}
                  onChange={(e) => setAiAssisted(e.target.checked)}
                  className="w-5 h-5 accent-[var(--admin-accent)] border-[var(--admin-border)] rounded focus:ring-[var(--admin-accent)] focus:ring-2 cursor-pointer"
                />
                <label htmlFor="ai-assisted" className="text-sm font-medium text-[var(--admin-text)] cursor-pointer">
                  AI-assisted disclaimer
                </label>
                <Tooltip text='Adds a tiny italic notice below the byline: "This article was generated with AI assistance. All content was reviewed, edited, and fact-checked by [author]."' />
              </div>

              {/* When the AI disclaimer is on, a REAL author who fact-checked the
                  article is required — never "Powered by diffuse.ai". */}
              {aiAssisted && (
                <div className="space-y-2 rounded-lg border border-[var(--admin-accent)]/30 bg-[var(--admin-table-header-bg)] p-4">
                  <AuthorPicker
                    authorId={aiFactCheckerId}
                    authorName={aiFactCheckerName}
                    onChange={({ authorId, authorName: name }) => {
                      setAiFactCheckerId(authorId);
                      setAiFactCheckerName(name);
                    }}
                    label="Fact-checked by *"
                  />
                  <p className="text-xs text-[var(--admin-text-muted)]">
                    Required for the AI disclaimer. Choose the real author who reviewed and
                    fact-checked this article (pick a managed author — it can&rsquo;t be
                    &ldquo;Powered by diffuse.ai&rdquo;).
                  </p>
                </div>
              )}

              {/* Cross-post: also publish this article to other tenant sites. */}
              <CrossPostSelector value={crossPostTenantIds} onChange={setCrossPostTenantIds} recap={isRecap} />

              <div>
                <label className="block text-sm font-semibold text-[var(--admin-text)] mb-2">
                  Title *
                </label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full border border-[var(--admin-border)] bg-[var(--admin-table-header-bg)] text-[var(--admin-text)] rounded-md px-4 py-3 text-lg focus:outline-none focus:ring-2 focus:ring-[var(--admin-accent)] focus:border-[var(--admin-accent)]"
                  required
                />
              </div>

              <div>
                <label className="block text-sm font-semibold text-[var(--admin-text)] mb-2">
                  Subtitle
                </label>
                <input
                  type="text"
                  value={subtitle}
                  onChange={(e) => setSubtitle(e.target.value)}
                  className="w-full border border-[var(--admin-border)] bg-[var(--admin-table-header-bg)] text-[var(--admin-text)] rounded-md px-4 py-2 focus:outline-none focus:ring-1 focus:ring-[var(--admin-accent)]"
                />
              </div>

              <div>
                <label className="block text-sm font-semibold text-[var(--admin-text)] mb-2">
                  Excerpt *
                </label>
                <textarea
                  value={excerpt}
                  onChange={(e) => setExcerpt(e.target.value)}
                  rows={3}
                  className="w-full border border-[var(--admin-border)] bg-[var(--admin-table-header-bg)] text-[var(--admin-text)] rounded-md px-4 py-2 focus:outline-none focus:ring-1 focus:ring-[var(--admin-accent)]"
                  required
                />
              </div>
            </div>
          </div>

          {recapsEnabled(tenantSlug) && <p className="mb-3 text-sm text-[var(--admin-text-muted)]">Regular news is free. Selecting Meeting Recaps applies the shared recap allowance and subscription automatically. Admin-only content remains private.</p>}
          <ArticleVisibilitySelector
            value={visibility}
            onChange={setVisibility}
            disabled={saving}
          />

          {!isRecap && <>
          {/* Featured Image */}
          <div className="bg-[var(--admin-card-bg)] rounded-lg border border-[var(--admin-border)] p-6">
            <h2 className="text-xl font-semibold text-white mb-4">Featured Image (Cover)</h2>
            
            {/* Toggle */}
            <div className="flex items-center gap-3 mb-4 p-4 bg-[var(--admin-table-header-bg)] rounded-lg">
              <label className="text-sm font-semibold text-[var(--admin-text)]">
                Use Featured Image:
              </label>
              <button
                type="button"
                onClick={() => setUseFeaturedImage(!useFeaturedImage)}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition ${
                  useFeaturedImage ? "bg-[var(--admin-accent)]" : "bg-[var(--admin-table-header-bg)] border border-[var(--admin-border)]"
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition ${
                    useFeaturedImage ? "translate-x-6" : "translate-x-1"
                  }`}
                />
              </button>
              <span className="text-sm text-[var(--admin-text-muted)]">
                {useFeaturedImage ? "Yes" : "No"}
              </span>
            </div>

            {useFeaturedImage && (
              <div className="space-y-4">
                {!imagePreview && !currentImageUrl ? (
                  <div>
                    <label className="block w-full border-2 border-dashed border-[var(--admin-border)] rounded-lg p-8 text-center hover:border-[var(--admin-accent)] transition cursor-pointer bg-[var(--admin-table-header-bg)]">
                      <svg
                        className="mx-auto h-12 w-12 text-[var(--admin-text-muted)]"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={2}
                          d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"
                        />
                      </svg>
                      <p className="mt-2 text-sm text-[var(--admin-text-muted)]">
                        Click to upload new featured image
                      </p>
                      <input
                        type="file"
                        accept="image/*"
                        onChange={handleImageChange}
                        className="hidden"
                      />
                    </label>
                  </div>
                ) : (
                  <div className="relative">
                    <img
                      src={imagePreview || currentImageUrl || ""}
                      alt="Preview"
                      className="w-full h-64 object-cover rounded-lg"
                    />
                    <button
                      type="button"
                      onClick={removeImage}
                      className="absolute top-2 right-2 bg-red-600 text-white p-2 rounded-lg hover:bg-red-700"
                    >
                      Remove
                    </button>
                    {!imagePreview && currentImageUrl && (
                      <label className="absolute bottom-2 right-2 bg-[var(--admin-accent)] text-black px-4 py-2 rounded-lg hover:opacity-90 cursor-pointer">
                        Change Image
                        <input
                          type="file"
                          accept="image/*"
                          onChange={handleImageChange}
                          className="hidden"
                        />
                      </label>
                    )}
                  </div>
                )}

                {(imagePreview || currentImageUrl) && (
                  <>
                    <input
                      type="text"
                      value={imageCaption}
                      onChange={(e) => setImageCaption(e.target.value)}
                      className="w-full border border-[var(--admin-border)] bg-[var(--admin-table-header-bg)] text-[var(--admin-text)] rounded-md px-4 py-2 focus:outline-none focus:ring-1 focus:ring-[var(--admin-accent)]"
                      placeholder="Image caption (optional)"
                    />
                    <input
                      type="text"
                      value={imageCredit}
                      onChange={(e) => setImageCredit(e.target.value)}
                      className="w-full border border-[var(--admin-border)] bg-[var(--admin-table-header-bg)] text-[var(--admin-text)] rounded-md px-4 py-2 focus:outline-none focus:ring-1 focus:ring-[var(--admin-accent)]"
                      placeholder="Photo credit (optional)"
                    />
                  </>
                )}
              </div>
            )}

            {!useFeaturedImage && (
              <p className="text-sm text-[var(--admin-text-muted)] italic">
                No featured image will be displayed.
              </p>
            )}
          </div>

          </>}

          {/* Content Blocks */}
          <div className="bg-[var(--admin-card-bg)] rounded-lg border border-[var(--admin-border)] p-6">
            <h2 className="text-xl font-semibold text-white mb-4">Article Content</h2>
            <BlockEditor blocks={contentBlocks} onChange={setContentBlocks} />
          </div>

          {/* Sections */}
          <div className="bg-[var(--admin-card-bg)] rounded-lg border border-[var(--admin-border)] p-6">
            <h2 className="text-xl font-semibold text-white mb-4">Sections *</h2>
            <SectionSelector selectedSections={sections} onChange={setSections} />
            {isRecap && <RecapFields town={meetingTown} date={meetingDate} onTownChange={setMeetingTown} onDateChange={setMeetingDate} />}
          </div>

          {/* Category & Tags */}
          <div className="bg-[var(--admin-card-bg)] rounded-lg border border-[var(--admin-border)] p-6">
            <h2 className="text-xl font-semibold text-white mb-4">Category & Tags</h2>
            <div className="space-y-4">
              <CategorySelector value={category} onChange={setCategory} />

              <div>
                <label className="block text-sm font-semibold text-[var(--admin-text)] mb-2">
                  Tags
                </label>
                <TagSelector selectedTags={tags} onChange={setTags} />
              </div>
            </div>
          </div>

          {/* Options */}
          <div className="bg-[var(--admin-card-bg)] rounded-lg border border-[var(--admin-border)] p-6">
            <h2 className="text-xl font-semibold text-white mb-4">Article Options</h2>
            <div className="space-y-3">
              <label className="flex items-center gap-3">
                <input
                  type="checkbox"
                  checked={isFeatured}
                  onChange={(e) => setIsFeatured(e.target.checked)}
                  className="w-5 h-5 accent-[var(--admin-accent)]"
                />
                <span className="text-sm font-medium flex items-center">
                  Featured Article (Top Stories)
                  <Tooltip text="Check this to mark the article as 'featured'. Featured articles appear in the 'Top Stories' section on the homepage, giving them prominent placement. Use this for your most important stories of the day." />
                </span>
              </label>

              <div className="space-y-3">
                <label className="flex items-center gap-3">
                  <input
                    type="checkbox"
                    checked={isBreaking}
                    onChange={(e) => setIsBreaking(e.target.checked)}
                    className="w-5 h-5 accent-[var(--admin-accent)]"
                  />
                  <span className="text-sm font-medium flex items-center">
                    Breaking News
                    <Tooltip text="Check this for urgent, time-sensitive news that's currently developing. Breaking news articles display a special 'BREAKING' badge and are prioritized at the top of news feeds. Use sparingly for truly urgent stories." />
                  </span>
                </label>

                {isBreaking && (
                  <div className="ml-8 p-4 bg-red-950/20 rounded-lg border border-red-800/40">
                    <label className="block text-sm font-semibold text-[var(--admin-text)] mb-2 flex items-center">
                      Breaking News Duration (hours)
                      <Tooltip text="How many hours this article should remain as breaking news. After this duration, it will automatically stop showing in the breaking news banner. Default is 24 hours." />
                    </label>
                    <input
                      type="number"
                      value={breakingNewsDuration}
                      onChange={(e) => setBreakingNewsDuration(Math.max(1, parseInt(e.target.value) || 24))}
                      min="1"
                      max="168"
                      className="w-32 border border-[var(--admin-border)] bg-[var(--admin-table-header-bg)] text-[var(--admin-text)] rounded-md px-3 py-2 text-sm"
                    />
                    <p className="text-xs text-[var(--admin-text-muted)] mt-1">
                      Breaking news will expire after {breakingNewsDuration} hour{breakingNewsDuration !== 1 ? 's' : ''} and automatically stop displaying in the banner.
                    </p>
                  </div>
                )}
              </div>

            </div>
          </div>

          {/* SEO */}
          <div className="bg-[var(--admin-card-bg)] rounded-lg border border-[var(--admin-border)] p-6">
            <h2 className="text-xl font-semibold text-white mb-4">SEO Settings</h2>
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-semibold text-[var(--admin-text)] mb-2">
                  Meta Title (for Google)
                </label>
                <input
                  type="text"
                  value={metaTitle}
                  onChange={(e) => setMetaTitle(e.target.value)}
                  maxLength={60}
                  className="w-full border border-[var(--admin-border)] bg-[var(--admin-table-header-bg)] text-[var(--admin-text)] rounded-md px-4 py-2 focus:outline-none focus:ring-1 focus:ring-[var(--admin-accent)]"
                />
                <p className="text-xs text-[var(--admin-text-muted)] mt-1">
                  {metaTitle.length}/60 characters
                </p>
              </div>

              <div>
                <label className="block text-sm font-semibold text-[var(--admin-text)] mb-2">
                  Meta Description (for Google)
                </label>
                <textarea
                  value={metaDescription}
                  onChange={(e) => setMetaDescription(e.target.value)}
                  maxLength={160}
                  rows={3}
                  className="w-full border border-[var(--admin-border)] bg-[var(--admin-table-header-bg)] text-[var(--admin-text)] rounded-md px-4 py-2 focus:outline-none focus:ring-1 focus:ring-[var(--admin-accent)]"
                />
                <p className="text-xs text-[var(--admin-text-muted)] mt-1">
                  {metaDescription.length}/160 characters
                </p>
              </div>
            </div>
          </div>

          {/* Publishing Options */}
          <div className="bg-[var(--admin-card-bg)] rounded-lg border border-[var(--admin-border)] p-6">
            <h2 className="text-xl font-semibold text-white mb-4 flex items-center">
              {article?.status === "published" ? "Update Article" : "Publishing"}
              <Tooltip text={article?.status === "published" ? "Update your published article immediately or schedule the changes for later." : "Control when your article goes live. You can publish immediately, save as a draft to work on later, or schedule it to publish automatically at a future date and time."} />
            </h2>
            
            <div className="space-y-4">
              {/* For published articles - show update options */}
              {article?.status === "published" ? (
                <>
                  <div className="bg-[var(--admin-accent)]/10 border border-[var(--admin-accent)]/30 rounded-lg p-4 mb-4">
                    <p className="text-sm text-[var(--admin-text)]">
                      <strong>Note:</strong> This article is currently published and visible to readers. 
                      You can update it immediately or schedule the changes for later.
                    </p>
                  </div>

                  <div>
                    <div className="flex items-center gap-2 mb-2">
                      <label className="text-sm font-semibold text-[var(--admin-text)] flex items-center">
                        Schedule Update For (optional)
                        <Tooltip text="Schedule when these changes should go live. Leave empty to update the article immediately. The updated version will replace the current version at the scheduled time." />
                      </label>
                    </div>
                    <DateTimePicker
                      value={scheduledFor}
                      onChange={setScheduledFor}
                    />
                  </div>

                  <div className="flex flex-wrap gap-3 pt-4">
                    <button
                      type="button"
                      onClick={() => handleUpdate("publish")}
                      disabled={saving}
                      className="min-w-0 flex-1 px-6 py-3 bg-[var(--admin-accent)] text-black rounded-lg hover:opacity-90 disabled:opacity-50 font-semibold"
                    >
                      {saving ? "Updating..." : "Update Article Now"}
                    </button>

                    <button
                      type="button"
                      onClick={() => setPreviewOpen(true)}
                      className="px-6 py-3 rounded-lg font-semibold border-2 border-[var(--admin-accent)] bg-[var(--admin-card-bg)] text-[var(--admin-accent)] hover:bg-[var(--admin-accent)]/10"
                      title="See how this article will look to readers before publishing"
                    >
                      Preview article
                    </button>

                    <button
                      type="button"
                      onClick={() => handleUpdate("schedule")}
                      disabled={saving || !scheduledFor}
                      className="min-w-0 flex-1 px-6 py-3 bg-amber-600 text-white rounded-lg hover:bg-amber-700 disabled:opacity-50 font-semibold"
                    >
                      Schedule Update
                    </button>
                  </div>

                  <div className="pt-2 text-xs text-[var(--admin-text-muted)] border-t border-[var(--admin-border)] mt-4">
                    <p>• <strong>Update Article Now:</strong> Changes go live immediately</p>
                    <p>• <strong>Schedule Update:</strong> Changes go live at the date/time you set above</p>
                  </div>
                </>
              ) : (
                /* For drafts/scheduled - show normal publishing options */
                <>
                  <div>
                    <div className="flex items-center gap-2 mb-2">
                      <label className="text-sm font-semibold text-[var(--admin-text)] flex items-center">
                        Schedule For (optional)
                        <Tooltip text="Set a specific date and time (Eastern Time) for this article to be automatically published. Leave empty to publish immediately or save as draft." />
                      </label>
                    </div>
                    <DateTimePicker
                      value={scheduledFor}
                      onChange={setScheduledFor}
                    />
                  </div>

                  <div className="flex flex-wrap gap-3 pt-4">
                    <button
                      type="button"
                      onClick={() => handleUpdate("draft")}
                      disabled={saving}
                      className="px-6 py-3 bg-[var(--admin-table-header-bg)] border border-[var(--admin-border)] text-[var(--admin-text)] rounded-lg hover:bg-[var(--admin-table-row-hover)] disabled:opacity-50 font-semibold"
                    >
                      Save as Draft
                    </button>

                    <button
                      type="button"
                      onClick={() => handleUpdate("schedule")}
                      disabled={saving || !scheduledFor}
                      className="px-6 py-3 bg-amber-600 text-white rounded-lg hover:bg-amber-700 disabled:opacity-50 font-semibold"
                    >
                      Schedule
                    </button>

                    <button
                      type="button"
                      onClick={() => setPreviewOpen(true)}
                      className="px-6 py-3 rounded-lg font-semibold border-2 border-[var(--admin-accent)] bg-[var(--admin-card-bg)] text-[var(--admin-accent)] hover:bg-[var(--admin-accent)]/10"
                      title="See how this article will look to readers before publishing"
                    >
                      Preview article
                    </button>

                    <button
                      type="button"
                      onClick={() => handleUpdate("publish")}
                      disabled={saving}
                      className="px-6 py-3 bg-[var(--admin-accent)] text-black rounded-lg hover:opacity-90 disabled:opacity-50 font-semibold"
                    >
                      {saving ? "Publishing..." : "Publish Now"}
                    </button>
                  </div>

                  <div className="pt-2 space-y-1 text-xs text-[var(--admin-text-muted)] border-t border-[var(--admin-border)]">
                    <p>• <strong>Save as Draft:</strong> Article saved but NOT visible to public</p>
                    <p>• <strong>Schedule:</strong> Article will auto-publish at the date/time you set above</p>
                    <p>• <strong>Publish Now:</strong> Article goes live immediately</p>
                  </div>
                </>
              )}
            </div>
          </div>
        </form>
      </AdminPageLayout>

      <ArticlePreviewModal
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
        title={title}
        subtitle={subtitle}
        excerpt={excerpt}
        contentBlocks={contentBlocks}
        legacyContent=""
        imageUrl={isRecap ? thumbnailUrl(meetingTown, meetingDate) : useFeaturedImage ? imagePreview || currentImageUrl : null}
        imageCaption={isRecap ? "" : imageCaption}
        imageCredit={isRecap ? "" : imageCredit}
        recap={isRecap}
        authorName={authorName}
      />
    </>
  );
}
