-- Local bootstrap ONLY; never include in a production migration runner.
-- Schema and policies come from the shared production migration.
UPDATE public.meeting_recap_settings SET enabled=true,articles_free=true,billing_livemode=false WHERE id='network';
