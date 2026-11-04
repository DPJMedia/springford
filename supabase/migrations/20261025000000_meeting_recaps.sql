-- Apply before enabling Meeting Recaps. Existing restrictions remain while disabled.
-- Recap bodies are always protected. No existing customer data is removed.
BEGIN;
ALTER TABLE public.articles ADD COLUMN IF NOT EXISTS meeting_date date;
ALTER TABLE public.articles ADD COLUMN IF NOT EXISTS meeting_town text;
ALTER TABLE public.articles ADD COLUMN IF NOT EXISTS recap_group_id uuid;
CREATE TABLE IF NOT EXISTS public.meeting_recap_settings(id text PRIMARY KEY DEFAULT 'network',monthly_price_cents integer NOT NULL DEFAULT 499 CHECK(monthly_price_cents BETWEEN 100 AND 100000),free_recaps integer NOT NULL DEFAULT 1 CHECK(free_recaps BETWEEN 0 AND 100),report_email text NOT NULL DEFAULT 'news@dpjmedia.com',disclaimer text NOT NULL DEFAULT 'This recap was prepared with AI assistance and reviewed by our editorial team. It is a summary for readers and should not be considered official meeting minutes. Please consult the municipality’s official records for the complete account.');
INSERT INTO public.meeting_recap_settings(id)VALUES('network') ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS public.meeting_recap_subscriptions(user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,status text NOT NULL,paid_through timestamptz,stripe_subscription_id text UNIQUE,updated_at timestamptz DEFAULT now());
CREATE TABLE IF NOT EXISTS public.meeting_recap_meters(subject_key text PRIMARY KEY);
CREATE TABLE IF NOT EXISTS public.meeting_recap_reads(subject_key text NOT NULL,recap_id uuid NOT NULL,first_read_at timestamptz DEFAULT now(),PRIMARY KEY(subject_key,recap_id));
CREATE TABLE IF NOT EXISTS public.meeting_recap_events(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),event_type text NOT NULL CHECK(event_type IN('free_read','paywall_view','subscribe_click','subscription_completed')),subject_key text NOT NULL,article_id uuid,tenant_id uuid,created_at timestamptz DEFAULT now());
CREATE UNIQUE INDEX IF NOT EXISTS recap_unique_read_events ON public.meeting_recap_events(event_type,subject_key,article_id) WHERE event_type IN('free_read','paywall_view');
ALTER TABLE public.meeting_recap_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meeting_recap_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meeting_recap_meters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meeting_recap_reads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meeting_recap_events ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.meeting_recap_settings TO anon,authenticated;
DROP POLICY IF EXISTS "recap settings public" ON public.meeting_recap_settings;
DROP POLICY IF EXISTS "recap settings owner" ON public.meeting_recap_settings;
DROP POLICY IF EXISTS "recap subscription own read" ON public.meeting_recap_subscriptions;
CREATE POLICY "recap settings public" ON public.meeting_recap_settings FOR SELECT USING(true);

CREATE POLICY "recap subscription own read" ON public.meeting_recap_subscriptions FOR SELECT TO authenticated USING(user_id=auth.uid() OR app_private.is_super_admin());
GRANT SELECT ON public.meeting_recap_subscriptions TO authenticated;
GRANT ALL ON public.meeting_recap_settings,public.meeting_recap_subscriptions,public.meeting_recap_meters,public.meeting_recap_reads,public.meeting_recap_events TO service_role;
DROP POLICY IF EXISTS "regular published articles free" ON public.articles;
DROP POLICY IF EXISTS "article public body" ON public.articles;
DROP POLICY IF EXISTS "article subscribed body" ON public.articles;

ALTER TABLE public.meeting_recap_settings ADD COLUMN IF NOT EXISTS enabled boolean NOT NULL DEFAULT false;
ALTER TABLE public.meeting_recap_settings ADD COLUMN IF NOT EXISTS articles_free boolean NOT NULL DEFAULT false;
ALTER TABLE public.meeting_recap_settings ADD COLUMN IF NOT EXISTS billing_livemode boolean NOT NULL DEFAULT false;
ALTER TABLE public.meeting_recap_settings ADD COLUMN IF NOT EXISTS stripe_product_id text;
ALTER TABLE public.meeting_recap_settings ADD COLUMN IF NOT EXISTS stripe_price_id text;
ALTER TABLE public.meeting_recap_settings ADD COLUMN IF NOT EXISTS version bigint NOT NULL DEFAULT 1;
ALTER TABLE public.meeting_recap_subscriptions ADD COLUMN IF NOT EXISTS stripe_livemode boolean NOT NULL DEFAULT false;
ALTER TABLE public.meeting_recap_subscriptions ADD COLUMN IF NOT EXISTS stripe_customer_id text;
ALTER TABLE public.meeting_recap_subscriptions ADD COLUMN IF NOT EXISTS stripe_price_id text;
ALTER TABLE public.meeting_recap_subscriptions ADD COLUMN IF NOT EXISTS cancel_at_period_end boolean NOT NULL DEFAULT false;
ALTER TABLE public.meeting_recap_subscriptions ADD COLUMN IF NOT EXISTS canceled_at timestamptz;
ALTER TABLE public.meeting_recap_subscriptions ADD COLUMN IF NOT EXISTS last_event_created bigint;
ALTER TABLE public.meeting_recap_subscriptions ADD COLUMN IF NOT EXISTS last_event_id text;
ALTER TABLE public.meeting_recap_events ADD COLUMN IF NOT EXISTS stripe_subscription_id text;
ALTER TABLE public.meeting_recap_events ADD COLUMN IF NOT EXISTS stripe_livemode boolean;
CREATE UNIQUE INDEX IF NOT EXISTS recap_unique_subscription_events ON public.meeting_recap_events(stripe_subscription_id,stripe_livemode) WHERE event_type='subscription_completed' AND stripe_subscription_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS recap_events_tenant_created ON public.meeting_recap_events(tenant_id,created_at);
CREATE INDEX IF NOT EXISTS recap_events_created ON public.meeting_recap_events(created_at);
CREATE INDEX IF NOT EXISTS recap_events_subject ON public.meeting_recap_events(subject_key);
CREATE TABLE IF NOT EXISTS public.meeting_recap_customers (
 user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 stripe_livemode boolean NOT NULL DEFAULT false,stripe_customer_id text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(user_id,stripe_livemode),UNIQUE(stripe_customer_id,stripe_livemode)
);
CREATE TABLE IF NOT EXISTS public.meeting_recap_billing_events (
 event_id text NOT NULL,stripe_livemode boolean NOT NULL,event_created bigint NOT NULL,
 user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,stripe_subscription_id text NOT NULL,
 applied boolean NOT NULL DEFAULT false,created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(event_id,stripe_livemode)
);
ALTER TABLE public.meeting_recap_customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meeting_recap_billing_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.meeting_recap_settings,public.meeting_recap_customers,public.meeting_recap_subscriptions,public.meeting_recap_billing_events,public.meeting_recap_meters,public.meeting_recap_reads,public.meeting_recap_events FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.meeting_recap_settings TO anon,authenticated;
GRANT SELECT ON public.meeting_recap_subscriptions TO authenticated;
GRANT ALL ON public.meeting_recap_settings,public.meeting_recap_customers,public.meeting_recap_subscriptions,public.meeting_recap_billing_events,public.meeting_recap_meters,public.meeting_recap_reads,public.meeting_recap_events TO service_role;
-- Publication scoping must not require readers to SELECT private tenant rows.
-- Other publications in this database retain their existing newsletter rules.
CREATE OR REPLACE FUNCTION app_private.meeting_recaps_publication(p_tenant uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.tenants WHERE id=p_tenant AND is_active=true AND slug IN('spring-ford','phoenixville-press','phoenixville'));
$$;
REVOKE ALL ON FUNCTION app_private.meeting_recaps_publication(uuid)FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_private.meeting_recaps_publication(uuid)TO anon,authenticated,service_role;
-- Apply the new free-news behavior only after the rollout is explicitly enabled.
CREATE POLICY "article public body" ON public.articles FOR SELECT TO anon,authenticated USING (
 status='published' AND published_at<=now() AND NOT(COALESCE(sections,'{}') @> ARRAY['meeting-recaps'])
 AND (COALESCE(visibility,'public')='public' OR (visibility='newsletter_subscribers' AND app_private.meeting_recaps_publication(articles.tenant_id) AND EXISTS(SELECT 1 FROM public.meeting_recap_settings WHERE id='network' AND articles_free)))
);
CREATE POLICY "article subscribed body" ON public.articles FOR SELECT TO authenticated USING (
 status='published' AND published_at<=now() AND visibility='newsletter_subscribers' AND NOT(COALESCE(sections,'{}') @> ARRAY['meeting-recaps'])
 AND EXISTS(SELECT 1 FROM public.tenant_newsletter_subscriptions s WHERE s.user_id=auth.uid() AND s.tenant_id=articles.tenant_id AND s.subscribed=true)
);

-- A legacy owner-run body view would bypass all article RLS. Keep its exact
-- SELECT columns, publication filter and ordering, but evaluate it as the reader.
-- Some isolated fixtures have a table at this name; alter only a real view.
DO $$
BEGIN
 IF EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'AND c.relname='published_articles'AND c.relkind='v')THEN
  ALTER VIEW public.published_articles SET(security_invoker=true,security_barrier=true);
 END IF;
END $$;

CREATE OR REPLACE FUNCTION public.recap_urlencode(value text) RETURNS text LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
 SELECT string_agg(CASE WHEN (byte BETWEEN 48 AND 57) OR (byte BETWEEN 65 AND 90) OR (byte BETWEEN 97 AND 122) OR byte IN(45,46,95,126) THEN chr(byte) ELSE '%'||upper(lpad(to_hex(byte),2,'0')) END,'' ORDER BY position)
 FROM (SELECT position,get_byte(convert_to(value,'UTF8'),position) AS byte FROM generate_series(0,octet_length(convert_to(value,'UTF8'))-1) AS position) AS bytes;
$$;
CREATE OR REPLACE FUNCTION public.prepare_meeting_recap()RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF COALESCE(NEW.sections,'{}') @> ARRAY['meeting-recaps'] THEN
  IF NEW.meeting_date IS NULL OR NULLIF(trim(NEW.meeting_town),'')IS NULL THEN RAISE EXCEPTION 'Meeting Recaps require a meeting date and town';END IF;
  IF length(NEW.meeting_town)>120 THEN RAISE EXCEPTION 'Meeting town is too long';END IF;
  NEW.recap_group_id:=COALESCE(NEW.recap_group_id,NEW.id);NEW.use_featured_image:=true;NEW.image_url:='/api/meeting-recaps/thumbnail?town='||public.recap_urlencode(NEW.meeting_town)||'&date='||NEW.meeting_date::text||'&style=minimal';
 END IF;RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS prepare_meeting_recap ON public.articles;
CREATE TRIGGER prepare_meeting_recap BEFORE INSERT OR UPDATE ON public.articles FOR EACH ROW EXECUTE FUNCTION public.prepare_meeting_recap();

-- Optimistic locking keeps two editors from silently overwriting price/settings.
-- Stripe IDs can only be written by the service route after server validation.
DROP FUNCTION IF EXISTS public.update_meeting_recap_settings(bigint,integer,integer,text,text,boolean,boolean,text,text);
CREATE OR REPLACE FUNCTION public.update_meeting_recap_settings(
 p_expected_version bigint,p_monthly_price_cents integer,p_free_recaps integer,p_report_email text,p_disclaimer text,
 p_enabled boolean DEFAULT NULL,p_billing_livemode boolean DEFAULT NULL,p_stripe_product_id text DEFAULT NULL,p_stripe_price_id text DEFAULT NULL,p_articles_free boolean DEFAULT NULL
)RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE cfg public.meeting_recap_settings;
BEGIN
 IF p_expected_version IS NULL OR p_monthly_price_cents IS NULL OR p_monthly_price_cents NOT BETWEEN 100 AND 100000
 OR p_free_recaps IS NULL OR p_free_recaps NOT BETWEEN 0 AND 100 OR p_report_email IS NULL
 OR p_report_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' OR length(p_report_email)>320
 OR p_disclaimer IS NULL OR length(p_disclaimer) NOT BETWEEN 30 AND 2000 THEN
  RAISE EXCEPTION 'Invalid recap settings' USING ERRCODE='22023';
 END IF;
 UPDATE public.meeting_recap_settings s SET
  monthly_price_cents=p_monthly_price_cents,free_recaps=p_free_recaps,report_email=trim(p_report_email),disclaimer=p_disclaimer,
  enabled=COALESCE(p_enabled,s.enabled),articles_free=COALESCE(p_articles_free,s.articles_free),billing_livemode=COALESCE(p_billing_livemode,s.billing_livemode),
  stripe_product_id=CASE WHEN (p_billing_livemode IS NOT NULL AND p_billing_livemode<>s.billing_livemode) OR p_monthly_price_cents<>s.monthly_price_cents THEN p_stripe_product_id ELSE COALESCE(p_stripe_product_id,s.stripe_product_id) END,
  stripe_price_id=CASE WHEN (p_billing_livemode IS NOT NULL AND p_billing_livemode<>s.billing_livemode) OR p_monthly_price_cents<>s.monthly_price_cents THEN p_stripe_price_id ELSE COALESCE(p_stripe_price_id,s.stripe_price_id) END,
  version=s.version+1
 WHERE s.id='network' AND s.version=p_expected_version RETURNING * INTO cfg;
 IF NOT FOUND THEN RAISE EXCEPTION 'Recap settings changed; reload and try again' USING ERRCODE='40001';END IF;
 RETURN to_jsonb(cfg);
END $$;
REVOKE ALL ON FUNCTION public.update_meeting_recap_settings(bigint,integer,integer,text,text,boolean,boolean,text,text,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.update_meeting_recap_settings(bigint,integer,integer,text,text,boolean,boolean,text,text,boolean) TO service_role;

-- Signature verification and an authoritative Stripe subscription retrieval are
-- the caller's responsibility. The audit row, entitlement and paid conversion
-- commit atomically. Older deliveries and duplicate events cannot roll access back.
-- Remove the prior prototype signature when upgrading an existing local DB.
DROP FUNCTION IF EXISTS public.apply_meeting_recap_subscription(text,bigint,uuid,text,text,text,text,timestamptz,boolean,timestamptz,uuid,boolean);
CREATE TABLE IF NOT EXISTS public.meeting_recap_sync_leases(
 user_id uuid NOT NULL REFERENCES auth.users(id)ON DELETE CASCADE,stripe_livemode boolean NOT NULL,
 attempt_id uuid NOT NULL,expires_at timestamptz NOT NULL,PRIMARY KEY(user_id,stripe_livemode)
);
ALTER TABLE public.meeting_recap_sync_leases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.meeting_recap_sync_leases FROM PUBLIC,anon,authenticated;
GRANT ALL ON public.meeting_recap_sync_leases TO service_role;
CREATE OR REPLACE FUNCTION public.claim_meeting_recap_sync(p_user uuid,p_livemode boolean,p_attempt uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE claimed uuid;
BEGIN
 IF p_user IS NULL OR p_livemode IS NULL OR p_attempt IS NULL THEN RAISE EXCEPTION 'Invalid synchronization request' USING ERRCODE='22023';END IF;
 INSERT INTO public.meeting_recap_sync_leases AS leases(user_id,stripe_livemode,attempt_id,expires_at)
 VALUES(p_user,p_livemode,p_attempt,now()+interval '120 seconds')ON CONFLICT(user_id,stripe_livemode)DO UPDATE SET attempt_id=EXCLUDED.attempt_id,expires_at=EXCLUDED.expires_at
 WHERE leases.expires_at<=now()RETURNING attempt_id INTO claimed;
 RETURN claimed IS NOT NULL;
END $$;
CREATE OR REPLACE FUNCTION public.release_meeting_recap_sync(p_user uuid,p_livemode boolean,p_attempt uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 DELETE FROM public.meeting_recap_sync_leases WHERE user_id=p_user AND stripe_livemode=p_livemode AND attempt_id=p_attempt;
$$;
REVOKE ALL ON FUNCTION public.claim_meeting_recap_sync(uuid,boolean,uuid),public.release_meeting_recap_sync(uuid,boolean,uuid)FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_meeting_recap_sync(uuid,boolean,uuid),public.release_meeting_recap_sync(uuid,boolean,uuid)TO service_role;
CREATE OR REPLACE FUNCTION public.apply_meeting_recap_subscription(
 p_event_id text,p_event_created bigint,p_user uuid,p_subscription text,p_customer text,p_price text,p_status text,
 p_paid_through timestamptz,p_cancel_at_period_end boolean,p_canceled_at timestamptz,p_tenant uuid DEFAULT NULL,p_livemode boolean DEFAULT false,p_sync_attempt uuid DEFAULT NULL
)RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE cfg public.meeting_recap_settings;existing public.meeting_recap_subscriptions;claimed text;
BEGIN
 IF p_event_id IS NULL OR length(p_event_id) NOT BETWEEN 1 AND 255 OR p_event_created IS NULL OR p_event_created<0
 OR p_user IS NULL OR p_subscription IS NULL OR length(p_subscription) NOT BETWEEN 1 AND 255
 OR p_customer IS NULL OR length(p_customer) NOT BETWEEN 1 AND 255 OR p_livemode IS NULL
 OR p_status IS NULL OR p_status NOT IN('active','trialing','past_due','canceled','unpaid','incomplete','incomplete_expired','paused') THEN
  RAISE EXCEPTION 'Invalid recap subscription' USING ERRCODE='22023';
 END IF;
 SELECT * INTO cfg FROM public.meeting_recap_settings WHERE id='network' FOR SHARE;
 -- Canonical API state may be newer than an old webhook's creation timestamp.
 -- A lease fences the whole retrieve-and-apply cycle. A worker that lost or
 -- outlived its lease cannot overwrite a more recent synchronization.
 IF p_sync_attempt IS NOT NULL THEN
  PERFORM user_id FROM public.meeting_recap_sync_leases WHERE user_id=p_user AND stripe_livemode=p_livemode AND attempt_id=p_sync_attempt AND expires_at>now()FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Subscription synchronization lease expired' USING ERRCODE='40001';END IF;
 END IF;
 INSERT INTO public.meeting_recap_billing_events(event_id,stripe_livemode,event_created,user_id,stripe_subscription_id)
 VALUES(p_event_id,p_livemode,p_event_created,p_user,p_subscription)ON CONFLICT DO NOTHING RETURNING event_id INTO claimed;
 IF claimed IS NULL THEN RETURN jsonb_build_object('applied',false,'duplicate',true,'stale',false);END IF;
 IF cfg.billing_livemode<>p_livemode THEN RETURN jsonb_build_object('applied',false,'duplicate',false,'stale',false,'modeMismatch',true);END IF;
 -- Stable user lock serializes deliveries even when subscription IDs change.
 INSERT INTO public.meeting_recap_meters(subject_key)VALUES('user:'||p_user::text)ON CONFLICT DO NOTHING;
 PERFORM subject_key FROM public.meeting_recap_meters WHERE subject_key='user:'||p_user::text FOR UPDATE;
 SELECT * INTO existing FROM public.meeting_recap_subscriptions WHERE user_id=p_user FOR UPDATE;
 IF existing.stripe_livemode=p_livemode AND (
  (p_sync_attempt IS NULL AND existing.last_event_created IS NOT NULL AND existing.last_event_created>p_event_created)
  OR (existing.stripe_subscription_id IS DISTINCT FROM p_subscription AND p_status IN('canceled','unpaid','incomplete_expired'))
 )THEN RETURN jsonb_build_object('applied',false,'duplicate',false,'stale',true);END IF;
 INSERT INTO public.meeting_recap_customers(user_id,stripe_livemode,stripe_customer_id)VALUES(p_user,p_livemode,p_customer)
 ON CONFLICT(user_id,stripe_livemode)DO UPDATE SET stripe_customer_id=EXCLUDED.stripe_customer_id;
 INSERT INTO public.meeting_recap_subscriptions(user_id,status,paid_through,stripe_subscription_id,stripe_livemode,stripe_customer_id,stripe_price_id,cancel_at_period_end,canceled_at,last_event_created,last_event_id,updated_at)
 VALUES(p_user,p_status,p_paid_through,p_subscription,p_livemode,p_customer,p_price,COALESCE(p_cancel_at_period_end,false),p_canceled_at,p_event_created,p_event_id,now())
 ON CONFLICT(user_id)DO UPDATE SET status=EXCLUDED.status,paid_through=EXCLUDED.paid_through,stripe_subscription_id=EXCLUDED.stripe_subscription_id,stripe_livemode=EXCLUDED.stripe_livemode,stripe_customer_id=EXCLUDED.stripe_customer_id,stripe_price_id=EXCLUDED.stripe_price_id,cancel_at_period_end=EXCLUDED.cancel_at_period_end,canceled_at=EXCLUDED.canceled_at,last_event_created=CASE WHEN public.meeting_recap_subscriptions.stripe_livemode=EXCLUDED.stripe_livemode THEN greatest(public.meeting_recap_subscriptions.last_event_created,EXCLUDED.last_event_created) ELSE EXCLUDED.last_event_created END,last_event_id=EXCLUDED.last_event_id,updated_at=now();
 -- Trials grant access, but are not reported as completed paid purchases.
 IF p_status='active' AND p_paid_through>now() THEN
  INSERT INTO public.meeting_recap_events(event_type,subject_key,tenant_id,stripe_subscription_id,stripe_livemode)
  VALUES('subscription_completed','user:'||p_user::text,p_tenant,p_subscription,p_livemode)ON CONFLICT DO NOTHING;
 END IF;
 UPDATE public.meeting_recap_billing_events SET applied=true WHERE event_id=p_event_id AND stripe_livemode=p_livemode;
 RETURN jsonb_build_object('applied',true,'duplicate',false,'stale',false);
END $$;
REVOKE ALL ON FUNCTION public.apply_meeting_recap_subscription(text,bigint,uuid,text,text,text,text,timestamptz,boolean,timestamptz,uuid,boolean,uuid)FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.apply_meeting_recap_subscription(text,bigint,uuid,text,text,text,text,timestamptz,boolean,timestamptz,uuid,boolean,uuid)TO service_role;

CREATE OR REPLACE FUNCTION public.read_meeting_recap(p_article uuid,p_user uuid,p_guest text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a public.articles;cfg public.meeting_recap_settings;subject text;guest text;recap uuid;used integer;mode text;already boolean;payload jsonb;staff boolean;premium boolean;reader_key text;preview text;
BEGIN
 SELECT * INTO a FROM public.articles WHERE id=p_article AND status='published' AND published_at<=now() AND COALESCE(sections,'{}') @> ARRAY['meeting-recaps'];
 IF NOT FOUND THEN RAISE EXCEPTION 'Recap not found';END IF;
 SELECT * INTO cfg FROM public.meeting_recap_settings WHERE id='network' FOR SHARE;
 SELECT EXISTS(SELECT 1 FROM public.user_profiles WHERE id=p_user AND is_super_admin IS TRUE)
 OR EXISTS(SELECT 1 FROM public.tenant_memberships WHERE user_id=p_user AND tenant_id=a.tenant_id AND role IN('admin','editor'))INTO staff;
 IF a.visibility='admin_only' AND NOT staff THEN RAISE EXCEPTION 'Recap not found';END IF;
 IF p_guest IS NULL OR p_guest !~ '^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'Invalid reader' USING ERRCODE='22023';END IF;
 IF p_user IS NOT NULL AND NOT EXISTS(SELECT 1 FROM auth.users WHERE id=p_user)THEN RAISE EXCEPTION 'Invalid reader' USING ERRCODE='22023';END IF;
 guest:='guest:'||p_guest;subject:=CASE WHEN p_user IS NULL THEN guest ELSE 'user:'||p_user::text END;
 -- Insertion and lock ordering match for guest and account requests.
 FOR reader_key IN SELECT DISTINCT k FROM unnest(ARRAY[subject,guest])AS keys(k)ORDER BY k LOOP
  INSERT INTO public.meeting_recap_meters(subject_key)VALUES(reader_key)ON CONFLICT DO NOTHING;
 END LOOP;
 PERFORM subject_key FROM public.meeting_recap_meters WHERE subject_key IN(subject,guest)ORDER BY subject_key FOR UPDATE;
 IF p_user IS NOT NULL THEN
  INSERT INTO public.meeting_recap_reads(subject_key,recap_id,first_read_at)
  SELECT subject,recap_id,first_read_at FROM public.meeting_recap_reads WHERE subject_key=guest ON CONFLICT DO NOTHING;
  -- Merge duplicate per-article stages, then stitch all remaining guest events
  -- to the account. Leaving a duplicate guest row would overcount readers.
  DELETE FROM public.meeting_recap_events e WHERE e.subject_key=guest AND e.event_type IN('free_read','paywall_view')
  AND EXISTS(SELECT 1 FROM public.meeting_recap_events other WHERE other.subject_key=subject AND other.article_id=e.article_id AND other.event_type=e.event_type);
  UPDATE public.meeting_recap_events SET subject_key=subject WHERE subject_key=guest;
 END IF;
 SELECT EXISTS(SELECT 1 FROM public.meeting_recap_subscriptions WHERE user_id=p_user AND status IN('active','trialing')AND paid_through>now()AND stripe_livemode=cfg.billing_livemode)INTO premium;
 recap:=COALESCE(a.recap_group_id,a.id);
 SELECT count(*)INTO used FROM public.meeting_recap_reads WHERE subject_key=subject;
 SELECT EXISTS(SELECT 1 FROM public.meeting_recap_reads WHERE subject_key=subject AND recap_id=recap)INTO already;
 mode:=CASE WHEN staff THEN 'staff' WHEN premium THEN 'subscriber' WHEN already OR used<cfg.free_recaps THEN 'free' ELSE 'locked' END;
 IF mode='free' AND NOT already THEN
  INSERT INTO public.meeting_recap_reads(subject_key,recap_id)VALUES(subject,recap)ON CONFLICT DO NOTHING;used:=used+1;
  INSERT INTO public.meeting_recap_events(event_type,subject_key,article_id,tenant_id)VALUES('free_read',subject,a.id,a.tenant_id)ON CONFLICT DO NOTHING;
 ELSIF mode='locked' THEN
  INSERT INTO public.meeting_recap_events(event_type,subject_key,article_id,tenant_id)VALUES('paywall_view',subject,a.id,a.tenant_id)ON CONFLICT DO NOTHING;
 END IF;
 payload:=to_jsonb(a)-ARRAY['updated_by','scheduled_for'];
 IF mode='locked' THEN
  SELECT COALESCE(b->>'content','')INTO preview FROM jsonb_array_elements(COALESCE(a.content_blocks,'[]'::jsonb))b WHERE b->>'type'='text' ORDER BY COALESCE((b->>'order')::integer,0)LIMIT 1;
  preview:=left(COALESCE(NULLIF(preview,''),a.content,''),650);
  payload:=jsonb_set(jsonb_set(payload,'{content}',to_jsonb(preview)),'{content_blocks}',jsonb_build_array(jsonb_build_object('id','recap-preview','type','text','order',0,'content',preview)));
 END IF;
 RETURN jsonb_build_object('article',payload,'mode',mode,'used',used,'remaining',greatest(cfg.free_recaps-used,0),'settings',to_jsonb(cfg),'signedIn',p_user IS NOT NULL);
END $$;
REVOKE ALL ON FUNCTION public.read_meeting_recap(uuid,uuid,text)FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.read_meeting_recap(uuid,uuid,text)TO service_role;

CREATE OR REPLACE FUNCTION public.get_meeting_recap_analytics(p_tenant uuid DEFAULT NULL,p_since timestamptz DEFAULT NULL,p_until timestamptz DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 WITH filtered AS(
  SELECT event_type,subject_key,stripe_livemode FROM public.meeting_recap_events
  WHERE(p_tenant IS NULL OR tenant_id=p_tenant)AND(p_since IS NULL OR created_at>=p_since)AND(p_until IS NULL OR created_at<p_until)
 ),kinds AS(SELECT unnest(ARRAY['free_read','paywall_view','subscribe_click','subscription_completed'])AS kind),counts AS(
  SELECT kinds.kind,count(DISTINCT f.subject_key)AS readers,count(f.event_type)AS events
  FROM kinds LEFT JOIN filtered f ON f.event_type=kinds.kind GROUP BY kinds.kind
 )
 SELECT jsonb_build_object('totals',jsonb_object_agg(kind,readers),'events',jsonb_object_agg(kind,events),
  'unique_readers',(SELECT count(DISTINCT subject_key)FROM filtered),
  'subscription_completions',jsonb_build_object(
   'test',(SELECT count(*)FROM filtered WHERE event_type='subscription_completed'AND stripe_livemode=false),
   'live',(SELECT count(*)FROM filtered WHERE event_type='subscription_completed'AND stripe_livemode=true),
   'local',(SELECT count(*)FROM filtered WHERE event_type='subscription_completed'AND stripe_livemode IS NULL)
  )
 )FROM counts;
$$;
REVOKE ALL ON FUNCTION public.get_meeting_recap_analytics(uuid,timestamptz,timestamptz)FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.get_meeting_recap_analytics(uuid,timestamptz,timestamptz)TO service_role;


-- A deletion fence shares the checkout's account lock. Checking billing and
-- recording closure atomically prevents a new session from being created between
-- an admin's safety check and removal of the underlying authentication account.
CREATE TABLE IF NOT EXISTS public.meeting_recap_account_closures(
 user_id uuid PRIMARY KEY REFERENCES auth.users(id)ON DELETE CASCADE,
 attempt_id uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.meeting_recap_account_closures ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.meeting_recap_account_closures FROM PUBLIC,anon,authenticated;
GRANT ALL ON public.meeting_recap_account_closures TO service_role;
CREATE OR REPLACE FUNCTION public.begin_meeting_recap_account_deletion(p_user uuid,p_attempt uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE existing uuid;
BEGIN
 IF p_user IS NULL OR p_attempt IS NULL THEN RAISE EXCEPTION 'Invalid account deletion request' USING ERRCODE='22023';END IF;
 INSERT INTO public.meeting_recap_meters(subject_key)VALUES('user:'||p_user::text)ON CONFLICT DO NOTHING;
 PERFORM subject_key FROM public.meeting_recap_meters WHERE subject_key='user:'||p_user::text FOR UPDATE;
 SELECT attempt_id INTO existing FROM public.meeting_recap_account_closures WHERE user_id=p_user FOR UPDATE;
 IF FOUND THEN
  IF existing=p_attempt THEN RETURN jsonb_build_object('ok',true);END IF;
  RETURN jsonb_build_object('ok',false,'reason','deletion_in_progress');
 END IF;
 IF EXISTS(SELECT 1 FROM public.meeting_recap_subscriptions WHERE user_id=p_user AND status NOT IN('canceled','incomplete_expired'))THEN
  RETURN jsonb_build_object('ok',false,'reason','subscription_active');
 END IF;
 IF EXISTS(SELECT 1 FROM public.meeting_recap_checkouts WHERE user_id=p_user AND(session_id IS NULL OR expires_at IS NULL OR expires_at>now()))THEN
  RETURN jsonb_build_object('ok',false,'reason','checkout_pending');
 END IF;
 INSERT INTO public.meeting_recap_account_closures(user_id,attempt_id)VALUES(p_user,p_attempt);
 RETURN jsonb_build_object('ok',true);
END $$;
CREATE OR REPLACE FUNCTION public.abort_meeting_recap_account_deletion(p_user uuid,p_attempt uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM subject_key FROM public.meeting_recap_meters WHERE subject_key='user:'||p_user::text FOR UPDATE;
 DELETE FROM public.meeting_recap_account_closures WHERE user_id=p_user AND attempt_id=p_attempt;
END $$;
REVOKE ALL ON FUNCTION public.begin_meeting_recap_account_deletion(uuid,uuid),public.abort_meeting_recap_account_deletion(uuid,uuid)FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.begin_meeting_recap_account_deletion(uuid,uuid),public.abort_meeting_recap_account_deletion(uuid,uuid)TO service_role;

-- A single open checkout per account/mode prevents simultaneous requests from
-- starting duplicate subscriptions. Unknown outcomes reuse the same Stripe
-- idempotency attempt; a lease expiry alone never creates a new attempt.
CREATE TABLE IF NOT EXISTS public.meeting_recap_checkouts(
 user_id uuid NOT NULL REFERENCES auth.users(id)ON DELETE CASCADE,
 stripe_livemode boolean NOT NULL,attempt_id uuid NOT NULL,stripe_price_id text NOT NULL,
 lease_expires_at timestamptz NOT NULL,session_id text,url text,expires_at timestamptz,
 attempt_created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,stripe_livemode)
);
ALTER TABLE public.meeting_recap_checkouts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.meeting_recap_checkouts FROM PUBLIC,anon,authenticated;
GRANT ALL ON public.meeting_recap_checkouts TO service_role;
CREATE OR REPLACE FUNCTION public.claim_meeting_recap_checkout(p_user uuid,p_livemode boolean,p_price text,p_attempt uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE current public.meeting_recap_checkouts;inserted uuid;claimed boolean:=false;cfg public.meeting_recap_settings;
BEGIN
 IF p_user IS NULL OR p_livemode IS NULL OR p_attempt IS NULL OR p_price IS NULL OR length(p_price)NOT BETWEEN 1 AND 255 THEN
  RAISE EXCEPTION 'Invalid checkout request' USING ERRCODE='22023';
 END IF;
 SELECT * INTO cfg FROM public.meeting_recap_settings WHERE id='network' FOR SHARE;
 IF NOT cfg.enabled OR cfg.billing_livemode<>p_livemode THEN RAISE EXCEPTION 'Recap checkout is unavailable' USING ERRCODE='55000';END IF;
 INSERT INTO public.meeting_recap_meters(subject_key)VALUES('user:'||p_user::text)ON CONFLICT DO NOTHING;
 PERFORM subject_key FROM public.meeting_recap_meters WHERE subject_key='user:'||p_user::text FOR UPDATE;
 IF EXISTS(SELECT 1 FROM public.meeting_recap_account_closures WHERE user_id=p_user)THEN RAISE EXCEPTION 'Account deletion is in progress; checkout is unavailable' USING ERRCODE='55000';END IF;
 INSERT INTO public.meeting_recap_checkouts(user_id,stripe_livemode,attempt_id,stripe_price_id,lease_expires_at)
 VALUES(p_user,p_livemode,p_attempt,p_price,now()+interval '60 seconds')ON CONFLICT DO NOTHING RETURNING attempt_id INTO inserted;
 SELECT * INTO current FROM public.meeting_recap_checkouts WHERE user_id=p_user AND stripe_livemode=p_livemode FOR UPDATE;
 IF inserted IS NOT NULL THEN claimed:=true;
 ELSIF current.session_id IS NOT NULL AND current.expires_at>now() THEN claimed:=false;
 ELSIF current.session_id IS NOT NULL THEN
  UPDATE public.meeting_recap_checkouts SET attempt_id=p_attempt,stripe_price_id=p_price,lease_expires_at=now()+interval '60 seconds',session_id=NULL,url=NULL,expires_at=NULL,attempt_created_at=now(),updated_at=now()
  WHERE user_id=p_user AND stripe_livemode=p_livemode RETURNING * INTO current;claimed:=true;
 ELSIF current.lease_expires_at<=now() THEN
  UPDATE public.meeting_recap_checkouts SET lease_expires_at=now()+interval '60 seconds',updated_at=now()
  WHERE user_id=p_user AND stripe_livemode=p_livemode RETURNING * INTO current;claimed:=true;
 END IF;
 RETURN jsonb_build_object('attempt_id',current.attempt_id,'price_id',current.stripe_price_id,'session_id',current.session_id,'url',current.url,'expires_at',current.expires_at,'lease_expires_at',current.lease_expires_at,'attempt_created_at',current.attempt_created_at,'claimed',claimed);
END $$;
CREATE OR REPLACE FUNCTION public.complete_meeting_recap_checkout(p_user uuid,p_livemode boolean,p_attempt uuid,p_session text,p_url text,p_expires_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE current public.meeting_recap_checkouts;
BEGIN
 IF p_user IS NULL OR p_livemode IS NULL OR p_attempt IS NULL OR p_session IS NULL OR length(p_session)NOT BETWEEN 1 AND 255
 OR p_url IS NULL OR length(p_url)>4096 OR p_url NOT LIKE 'https://%' OR p_expires_at IS NULL THEN
  RAISE EXCEPTION 'Invalid checkout completion' USING ERRCODE='22023';
 END IF;
 SELECT * INTO current FROM public.meeting_recap_checkouts WHERE user_id=p_user AND stripe_livemode=p_livemode FOR UPDATE;
 IF NOT FOUND OR current.attempt_id<>p_attempt THEN RAISE EXCEPTION 'Checkout attempt changed' USING ERRCODE='40001';END IF;
 IF current.session_id IS NOT NULL AND current.session_id<>p_session THEN RAISE EXCEPTION 'Checkout session changed' USING ERRCODE='40001';END IF;
 UPDATE public.meeting_recap_checkouts SET session_id=p_session,url=p_url,expires_at=p_expires_at,updated_at=now()
 WHERE user_id=p_user AND stripe_livemode=p_livemode RETURNING * INTO current;
 RETURN jsonb_build_object('attempt_id',current.attempt_id,'price_id',current.stripe_price_id,'session_id',current.session_id,'url',current.url,'expires_at',current.expires_at,'attempt_created_at',current.attempt_created_at);
END $$;
REVOKE ALL ON FUNCTION public.claim_meeting_recap_checkout(uuid,boolean,text,uuid),public.complete_meeting_recap_checkout(uuid,boolean,uuid,text,text,timestamptz)FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_meeting_recap_checkout(uuid,boolean,text,uuid),public.complete_meeting_recap_checkout(uuid,boolean,uuid,text,text,timestamptz)TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
