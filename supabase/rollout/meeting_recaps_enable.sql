-- OPERATIONAL RELEASE STEP, not an automatic migration. DO NOT RUN NOW.
-- Run only after the owner approves deployment, the new code has been deployed,
-- its environment/webhook have been checked, and the schema migration is applied.
-- Replace the placeholders in a reviewed working copy. This file deliberately
-- fails closed as committed. It makes no Stripe requests and creates no charges.
-- Record/export the existing settings and both tenant section_config values first.
BEGIN;
SET LOCAL meeting_recaps.release_authorized='NOT_AUTHORIZED';
SET LOCAL meeting_recaps.deployed_revision='REPLACE_WITH_VERIFIED_DEPLOYED_COMMIT';
SET LOCAL meeting_recaps.billing_mode='REPLACE_WITH_test_OR_live';
SET LOCAL meeting_recaps.stripe_product_id='REPLACE_WITH_VERIFIED_PRODUCT_ID';
SET LOCAL meeting_recaps.stripe_price_id='REPLACE_WITH_VERIFIED_PRICE_ID';
SET LOCAL meeting_recaps.price_cents='499';
-- Remain paused until payment acceptance is explicitly complete. Change to true
-- only when accepting real new subscriptions has also been approved.
SET LOCAL meeting_recaps.accept_subscriptions='false';

DO $$
DECLARE
 release_ack text:=current_setting('meeting_recaps.release_authorized',true);
 revision text:=current_setting('meeting_recaps.deployed_revision',true);
 mode text:=current_setting('meeting_recaps.billing_mode',true);
 product text:=current_setting('meeting_recaps.stripe_product_id',true);
 price text:=current_setting('meeting_recaps.stripe_price_id',true);
 amount integer;
 accept_new boolean;
 cfg public.meeting_recap_settings;
 tenant record;
 sections jsonb;
 revised_sections jsonb;
 revised_config jsonb;
 matches integer;
BEGIN
 IF release_ack IS DISTINCT FROM 'code-deployed-and-owner-approved' THEN
  RAISE EXCEPTION 'Release is not authorized. Deploy/review the code and obtain owner approval before enabling Meeting Recaps.';
 END IF;
 IF revision IS NULL OR revision !~ '^[a-f0-9]{40}$' THEN
  RAISE EXCEPTION 'Record the verified full deployed Git commit before enabling Meeting Recaps.';
 END IF;
 IF mode IS NULL OR mode NOT IN('test','live') OR product IS NULL OR product !~ '^prod_[A-Za-z0-9]+$' OR price IS NULL OR price !~ '^price_[A-Za-z0-9]+$' THEN
  RAISE EXCEPTION 'Supply verified, matching Stripe mode/product/price values.';
 END IF;
 IF current_setting('meeting_recaps.price_cents',true) IS NULL OR current_setting('meeting_recaps.price_cents',true) !~ '^[0-9]{3,6}$' THEN
  RAISE EXCEPTION 'Supply the verified monthly amount in cents.';
 END IF;
 amount:=current_setting('meeting_recaps.price_cents',true)::integer;
 IF amount NOT BETWEEN 100 AND 100000 THEN RAISE EXCEPTION 'Monthly amount is outside the permitted range.';END IF;
 IF current_setting('meeting_recaps.accept_subscriptions',true) IS NULL OR current_setting('meeting_recaps.accept_subscriptions',true) NOT IN('true','false') THEN
  RAISE EXCEPTION 'Choose explicitly whether new subscriptions may be accepted.';
 END IF;
 accept_new:=current_setting('meeting_recaps.accept_subscriptions',true)::boolean;
 IF to_regprocedure('public.apply_meeting_recap_subscription(text,bigint,uuid,text,text,text,text,timestamptz,boolean,timestamptz,uuid,boolean,uuid)') IS NULL THEN
  RAISE EXCEPTION 'Apply and verify the Meeting Recaps schema migration first.';
 END IF;
 SELECT * INTO cfg FROM public.meeting_recap_settings WHERE id='network' FOR UPDATE;
 IF NOT FOUND OR cfg.monthly_price_cents<>amount THEN
  RAISE EXCEPTION 'The database amount differs from the verified Stripe price; review pricing before continuing.';
 END IF;
 IF EXISTS(SELECT 1 FROM public.meeting_recap_subscriptions WHERE stripe_livemode<>(mode='live')AND status IN('active','trialing')AND paid_through>now()) THEN
  RAISE EXCEPTION 'Active entitlements exist in the other billing mode. Reconcile them before switching modes.';
 END IF;
 SELECT count(*)INTO matches FROM public.tenants WHERE slug IN('spring-ford','phoenixville-press')AND is_active=true;
 IF matches<>2 OR (SELECT count(DISTINCT slug)FROM public.tenants WHERE slug IN('spring-ford','phoenixville-press')AND is_active=true)<>2 THEN
  RAISE EXCEPTION 'Both expected active publications must exist exactly once.';
 END IF;
 FOR tenant IN SELECT id,slug,section_config FROM public.tenants WHERE slug IN('spring-ford','phoenixville-press')AND is_active=true ORDER BY slug FOR UPDATE LOOP
  IF jsonb_typeof(tenant.section_config)='array' THEN sections:=tenant.section_config;
  ELSIF jsonb_typeof(tenant.section_config)='object'AND jsonb_typeof(tenant.section_config->'sections')='array' THEN sections:=tenant.section_config->'sections';
  ELSE RAISE EXCEPTION 'Unrecognized section configuration for %. Review it without replacing existing metadata.',tenant.slug;
  END IF;
  IF jsonb_array_length(sections)=0 THEN RAISE EXCEPTION 'Existing sections for % are empty. Review the publication configuration first.',tenant.slug;END IF;
  SELECT count(*)INTO matches FROM jsonb_array_elements(sections)entry WHERE entry->>'slug'='meeting-recaps';
  IF matches>1 THEN RAISE EXCEPTION 'Duplicate Meeting Recaps entries exist for %. Review rather than deleting stored sections.',tenant.slug;END IF;
  IF matches=0 THEN revised_sections:=sections||jsonb_build_array(jsonb_build_object('slug','meeting-recaps','label','Meeting Recaps'));
  ELSE
   -- Preserve order and every other entry/field; only normalize this label.
   SELECT jsonb_agg(CASE WHEN entry->>'slug'='meeting-recaps' THEN jsonb_set(entry,'{label}',to_jsonb('Meeting Recaps'::text),true)ELSE entry END ORDER BY position)
   INTO revised_sections FROM jsonb_array_elements(sections)WITH ORDINALITY entries(entry,position);
  END IF;
  revised_config:=CASE WHEN jsonb_typeof(tenant.section_config)='array' THEN revised_sections ELSE jsonb_set(tenant.section_config,'{sections}',revised_sections,false)END;
  UPDATE public.tenants SET section_config=revised_config WHERE id=tenant.id AND section_config IS DISTINCT FROM revised_config;
 END LOOP;
 -- This is the coordinated free-news rollout, independent of purchase pausing.
 -- Do not reset allowance, correction email, disclaimer, reads or entitlements.
 UPDATE public.meeting_recap_settings SET billing_livemode=(mode='live'),stripe_product_id=product,stripe_price_id=price,
  articles_free=true,enabled=accept_new,version=version+1
 WHERE id='network'AND(billing_livemode,stripe_product_id,stripe_price_id,articles_free,enabled)
 IS DISTINCT FROM((mode='live'),product,price,true,accept_new);
END $$;
COMMIT;

-- Review only public configuration after the transaction. No reader data/keys.
SELECT id,enabled,articles_free,billing_livemode,monthly_price_cents,stripe_product_id,stripe_price_id,version FROM public.meeting_recap_settings WHERE id='network';
SELECT slug,section_config FROM public.tenants WHERE slug IN('spring-ford','phoenixville-press')ORDER BY slug;
