import { readFile } from "node:fs/promises";
import { seedLocalRecaps } from "./recaps-local-seed.mjs";
export async function initializeLocalDatabase(db, passwordHash) {
  const schema = JSON.parse(
    await readFile(
      new URL("../tests/fixtures/schema.json", import.meta.url),
      "utf8",
    ),
  );
  const initialized = (
    await db.query(
      "SELECT to_regclass('public.meeting_recap_settings') AS ready",
    )
  ).rows[0].ready;
  if (!initialized) {
    await db.exec(
      `CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role BYPASSRLS;CREATE SCHEMA auth;CREATE TABLE auth.users(id uuid PRIMARY KEY,email text UNIQUE,password_hash text,user_metadata jsonb DEFAULT '{}');CREATE TABLE public.auth_sessions(refresh_hash text PRIMARY KEY,user_id uuid REFERENCES auth.users(id)ON DELETE CASCADE);GRANT USAGE ON SCHEMA auth TO anon,authenticated,service_role;CREATE FUNCTION auth.uid()RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;CREATE FUNCTION auth.role()RETURNS text LANGUAGE sql STABLE AS $$SELECT current_setting('request.jwt.claim.role',true)$$;`,
    );
    const tables = new Map();
    for (const c of schema) {
      const cols = tables.get(c.table_name) || [];
      cols.push(c);
      tables.set(c.table_name, cols);
    }
    for (const [name, columns] of tables) {
      const cols = columns.map((c) => {
        const type =
          c.data_type === "USER-DEFINED"
            ? "text"
            : c.data_type === "ARRAY"
              ? "text[]"
              : c.data_type;
        let def = c.column_default;
        if (def && /nextval|auth\.|extensions\./.test(def)) def = null;
        return `"${c.column_name}" ${type}${c.column_name === "id" ? " PRIMARY KEY" : ""}${def ? " DEFAULT " + def : c.column_name === "id" && type === "uuid" ? " DEFAULT gen_random_uuid()" : ""}`;
      });
      await db.exec(`CREATE TABLE public."${name}"(${cols.join(",")});`);
    }
    await db.exec(
      `GRANT ALL ON ALL TABLES IN SCHEMA public TO anon,authenticated,service_role;REVOKE ALL ON public.auth_sessions FROM anon,authenticated;CREATE UNIQUE INDEX local_subscription_unique ON tenant_newsletter_subscriptions(user_id,tenant_id);CREATE FUNCTION get_admin_analytics_dashboard(timestamptz,timestamptz,timestamptz,timestamptz,text,integer,uuid)RETURNS jsonb LANGUAGE sql AS $$SELECT '{}'::jsonb$$;CREATE FUNCTION get_admin_user_ids()RETURNS SETOF uuid LANGUAGE sql AS $$SELECT id FROM user_profiles WHERE is_admin$$;CREATE FUNCTION get_super_admin_user_ids()RETURNS SETOF uuid LANGUAGE sql AS $$SELECT id FROM user_profiles WHERE is_super_admin$$;CREATE FUNCTION auto_publish_scheduled_articles()RETURNS void LANGUAGE sql AS $$SELECT$$;ALTER TABLE ads ENABLE ROW LEVEL SECURITY;ALTER TABLE ad_settings ENABLE ROW LEVEL SECURITY;ALTER TABLE ad_slot_assignments ENABLE ROW LEVEL SECURITY;CREATE POLICY public_ads ON ads FOR SELECT USING(true);CREATE POLICY public_ad_settings ON ad_settings FOR SELECT USING(true);CREATE POLICY public_ad_slots ON ad_slot_assignments FOR SELECT USING(true);`,
    );
    for (const file of [
      "20261015230000_immediate_security_guards.sql",
      "20261016000000_security_foundations.sql",
      "20261016004000_article_preview_author.sql",
      "20261016010000_private_data_access.sql",
    ])
      await db.exec(
        await readFile(
          new URL("../supabase/migrations/" + file, import.meta.url),
          "utf8",
        ),
      );
    await db.exec(
      `CREATE FUNCTION increment_article_view_count(article_id uuid)RETURNS void LANGUAGE sql SECURITY DEFINER AS $$UPDATE public.articles SET view_count=COALESCE(view_count,0)+1 WHERE id=article_id$$;CREATE FUNCTION increment_article_share_count(article_id uuid)RETURNS void LANGUAGE sql SECURITY DEFINER AS $$UPDATE public.articles SET share_count=COALESCE(share_count,0)+1 WHERE id=article_id$$;`,
    );
  }
  // Exercise the exact production schema and row policies in the local runtime.
  // The migration is repeatable so an existing prototype keeps its saved data.
  await db.exec(
    await readFile(
      new URL("../supabase/migrations/20261025000000_meeting_recaps.sql", import.meta.url),
      "utf8",
    ),
  );
  await db.exec(
    await readFile(
      new URL("../supabase/local/meeting_recaps.sql", import.meta.url),
      "utf8",
    ),
  );
  if (!initialized) await seedLocalRecaps(db, passwordHash);
  await db.exec(
    "UPDATE articles SET image_url=image_url WHERE sections @> ARRAY['meeting-recaps'] AND image_url NOT LIKE '%style=minimal%'",
  );
  await db.exec(
    `CREATE OR REPLACE FUNCTION increment_article_views(article_id uuid)RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$UPDATE public.articles SET view_count=COALESCE(view_count,0)+1 WHERE id=article_id$$;CREATE OR REPLACE FUNCTION increment_article_shares(article_id uuid)RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$UPDATE public.articles SET share_count=COALESCE(share_count,0)+1 WHERE id=article_id$$;`,
  );
}
