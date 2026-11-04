export type ArticleStatus = 'draft' | 'scheduled' | 'published' | 'archived';

/** Who can view the article on the public site when status is published */
export type ArticleVisibility = 'public' | 'newsletter_subscribers' | 'admin_only';

export type ArticleSection = 'hero' | 'world' | 'local' | 'sports' | 'business' | 'politics' | 'technology' | 'entertainment' | 'opinion' | 'general';

export interface ContentBlock {
  id: string;
  type: "text" | "image" | "video";
  content?: string;
  url?: string; // image src, uploaded video src, or YouTube URL/id
  /** For video blocks: "file" (uploaded) or "youtube". */
  provider?: "file" | "youtube";
  caption?: string;
  credit?: string;
  order: number;
}

export interface UserProfile {
  id: string;
  email: string;
  full_name: string | null;
  username: string | null;
  account_number: string | null;
  avatar_url: string | null;
  is_admin: boolean;
  is_super_admin: boolean;
  newsletter_subscribed: boolean;
  newsletter_subscribed_at: string | null;
  /** Stripe Customer id when user has started a support subscription checkout */
  stripe_customer_id?: string | null;
  /** Active recurring support subscription */
  stripe_support_subscription_id?: string | null;
  support_subscription_status?: string | null;
  support_subscription_interval?: string | null;
  support_subscription_amount_cents?: number | null;
  support_subscription_current_period_end?: string | null;
  support_subscription_cancel_at?: string | null;
  /** True when user canceled; still active until cancel_at / period end */
  support_subscription_cancel_at_period_end?: boolean | null;
  /** When the Stripe subscription object was created */
  support_subscription_started_at?: string | null;
  /** From Stripe subscription metadata: monthly_ongoing | monthly_limited | annual */
  support_subscription_plan?: string | null;
  created_at: string;
  updated_at: string;
}

export interface AuthorRow {
  id: string;
  name: string;
  slug: string;
  title: string | null;
  bio: string | null;
  email: string | null;
  avatar_url: string | null;
  cover_image_url: string | null;
  twitter_handle: string | null;
  linkedin_url: string | null;
  website_url: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

/** Author + tenant ids list (used by admin list/edit). */
export interface AuthorWithTenants extends AuthorRow {
  tenant_ids: string[];
}

export interface Article {
  meeting_date?: string | null;
  meeting_town?: string | null;
  recap_group_id?: string | null;
  id: string;
  created_at: string;
  updated_at: string;
  title: string;
  slug: string;
  subtitle: string | null;
  excerpt: string | null;
  content: string; // Legacy content (still supported)
  content_blocks: ContentBlock[]; // New: Block-based content
  image_url: string | null;
  image_caption: string | null;
  image_credit: string | null;
  use_featured_image: boolean; // New: Toggle for featured image
  status: ArticleStatus;
  published_at: string | null;
  scheduled_for: string | null;
  /** Legacy single section; null when unset (e.g. Diffuse import before editor picks sections). */
  section: ArticleSection | null;
  sections: string[]; // New: Multiple sections
  category: string | null;
  tags: string[] | null;
  author_id: string | null;
  author_name: string | null;
  /** New: FK to authors.id for the primary byline. */
  primary_author_id?: string | null;
  /** New: FK to authors.id for the co-byline. */
  co_author_id?: string | null;
  meta_title: string | null;
  meta_description: string | null;
  /** Set on syndicated/cross-posted copies; points to the canonical original. NULL = self-canonical. */
  canonical_url?: string | null;
  /** Managed author who fact-checked an AI-assisted article (shown in the AI disclaimer). */
  ai_fact_checker_id?: string | null;
  view_count: number;
  share_count: number;
  is_featured: boolean;
  is_breaking: boolean;
  breaking_news_duration: number; // Hours to stay as breaking news
  breaking_news_set_at: string | null; // When marked as breaking news
  allow_comments: boolean;
  is_advertisement: boolean;
  /** When the article is also is_advertisement, the byline name links to this external URL (new tab) instead of the internal author page. */
  sponsor_url?: string | null;
  /** Renders a tiny italic disclaimer under the byline crediting AI assistance reviewed/edited by the author. */
  ai_assisted?: boolean;
  updated_by: string | null;
  /** public: everyone; newsletter_subscribers: logged-in + newsletter_subscribed; admin_only: admin/super_admin */
  visibility: ArticleVisibility;
}

export interface Ad {
  id: string;
  title: string | null;
  image_url: string;
  link_url: string;
  ad_slot: string; // Legacy field, kept for backwards compatibility
  start_date: string; // ISO datetime string
  end_date: string; // ISO datetime string
  is_active: boolean;
  runtime_seconds: number | null; // Duration in seconds for rotation
  display_order: number; // Order in rotation sequence
  fill_section: boolean; // Whether to fill section with image (object-cover) or keep true size (object-contain)
  ad_label_color: string | null; // Hex color for "Advertisement" label (e.g. #ffffff); null = default gray
  ad_label_position?: "bottom-right" | "bottom-left" | "top-right" | "top-left" | null; // Position of "Advertisement" tag; null = bottom-right (requires DB column)
  created_at: string;
  updated_at: string;
  created_by: string | null;
}

export interface AdSlotAssignment {
  id: string;
  ad_id: string;
  ad_slot: string;
  fill_section: boolean; // Per-slot fill setting
  created_at: string;
}

export interface AdSetting {
  id: string;
  ad_slot: string;
  use_fallback: boolean;
  fallback_ad_code: string | null;
  updated_at: string;
  updated_by: string | null;
}

export interface DiffuseConnection {
  id: string;
  springford_user_id: string;
  diffuse_user_id: string;
  diffuse_email: string | null;
  springford_email: string | null;
  connected_at: string;
  last_sync_at: string | null;
  is_active: boolean;
}

export interface DiffuseImportedArticle {
  id: string;
  article_id: string;
  diffuse_output_id: string;
  diffuse_project_id: string;
  imported_by: string;
  imported_at: string;
}

/** Admin ad quoter — saved packages (JSON) + client / campaign dates */
/** Row from public.tenants — multi-tenant site configuration */
export interface TenantRow {
  id: string;
  name: string;
  slug: string;
  domain: string;
  from_email: string;
  from_name: string;
  /** JSON array of { slug, label } from DB */
  section_config: unknown;
  is_active: boolean;
  created_at: string;
}

export interface SavedAdQuote {
  id: string;
  tenant_id?: string | null;
  created_at: string;
  updated_at: string;
  created_by: string;
  name: string;
  client_name: string;
  start_date: string | null;
  end_date: string | null;
  package_data: Record<string, unknown>;
  total_usd: number | null;
  monthly_views_snapshot: number | null;
  /** Homepage + article view counts (30d) at save — used to reproduce article rate nudge */
  homepage_views_snapshot?: number | null;
  article_views_snapshot?: number | null;
  /** When true, total was set without full calculator (e.g. edited price) — hide package math */
  manual_total_override?: boolean | null;
}

export type CalendarEntryType = 'event' | 'article';

/** Row from public.calendar_events — community calendar entry (tenant-scoped). */
export interface CalendarEvent {
  id: string;
  tenant_id: string;
  /** YYYY-MM-DD */
  event_date: string;
  entry_type: CalendarEntryType;
  title: string;
  description: string | null;
  /** Hex color for the day chip, e.g. #2563eb; null = default. */
  color: string | null;
  image_url: string | null;
  /** Set for entry_type 'article' (links to the published article). */
  article_id: string | null;
  /** HH:MM[:SS] */
  start_time: string | null;
  end_time: string | null;
  location: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface Database {
  public: {
    Tables: {
      user_profiles: {
        Row: UserProfile;
        Insert: Omit<UserProfile, 'created_at' | 'updated_at'>;
        Update: Partial<Omit<UserProfile, 'id' | 'created_at' | 'updated_at'>>;
      };
      articles: {
        Row: Article;
        Insert: Omit<Article, 'id' | 'created_at' | 'updated_at'>;
        Update: Partial<Omit<Article, 'id' | 'created_at' | 'updated_at'>>;
      };
      ads: {
        Row: Ad;
        Insert: Omit<Ad, 'id' | 'created_at' | 'updated_at'>;
        Update: Partial<Omit<Ad, 'id' | 'created_at' | 'updated_at'>>;
      };
      ad_settings: {
        Row: AdSetting;
        Insert: Omit<AdSetting, 'id' | 'updated_at'>;
        Update: Partial<Omit<AdSetting, 'id' | 'updated_at'>>;
      };
      tenants: {
        Row: TenantRow;
        Insert: Omit<TenantRow, 'id' | 'created_at'>;
        Update: Partial<Omit<TenantRow, 'id' | 'created_at'>>;
      };
    };
  };
}
