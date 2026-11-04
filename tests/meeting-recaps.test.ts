import type { RecapAccess } from "../lib/meeting-recaps/shared";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, afterAll, describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
// The same isolated schema and fictional data used by the local prototype.
import { initializeLocalDatabase } from "../scripts/recaps-local-schema.mjs";
const db = new PGlite();
const id = (n: number) =>
  `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const guest = (letter: string) => createHash("sha256").update(letter).digest("hex");
let originalPublishedViewDefinition: string;
let legacyViewExposedRecap = false;
async function read(n: number, key: string, user: string | null = null) {
  return (
    await db.query<{ result: RecapAccess }>(
      "SELECT read_meeting_recap($1,$2,$3) AS result",
      [id(n), user, key],
    )
  ).rows[0].result;
}
beforeAll(
  async () => {
    await initializeLocalDatabase(db, (value: string) => value);
    // Model the actual production owner-run view, not the empty table in the
    // historical schema fixture. Its original grants bypass article RLS.
    await db.exec(`DROP TABLE public.published_articles;
      CREATE VIEW public.published_articles AS
      SELECT id,created_at,updated_at,title,slug,subtitle,excerpt,content,content_blocks,
        image_url,image_caption,published_at,section,sections,category,tags,author_name,
        view_count,share_count,is_featured,is_breaking,use_featured_image
      FROM public.articles WHERE status='published' AND published_at<=now() ORDER BY published_at DESC;
      GRANT SELECT ON public.published_articles TO anon,authenticated,service_role;`);
    originalPublishedViewDefinition = (await db.query<{definition:string}>(
      "SELECT pg_get_viewdef('public.published_articles'::regclass,true)AS definition",
    )).rows[0].definition;
    legacyViewExposedRecap = (await asRole("anon",null,
      "SELECT content FROM public.published_articles WHERE id='"+id(101)+"'",
    )).rows.length === 1;
    await db.exec(await readFile(new URL("../supabase/migrations/20261025000000_meeting_recaps.sql",import.meta.url),"utf8"));
  },
  30000,
);
afterAll(async () => db.close());
async function asRole(role: "anon" | "authenticated", user: string | null, sql: string) {
  await db.exec(`SET ROLE ${role}`);
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role',$2,false)", [user || "", role]);
  try {
    return await db.query(sql);
  } finally {
    await db.exec("RESET ROLE");
  }
}
describe("Meeting Recaps access boundaries", () => {
  it("grants one unique recap, preserves rereads, and withholds the rest of the body", async () => {
    const first = await read(101, guest("a"));
    expect(first.mode).toBe("free");
    expect(first.remaining).toBe(0);
    expect(first.article.content).toContain("You have reached the end");
    expect((await read(101, guest("a"))).mode).toBe("free");
    const next = await read(102, guest("a"));
    expect(next.mode).toBe("locked");
    expect(next.article.content.length).toBeLessThanOrEqual(650);
    expect(JSON.stringify(next.article)).not.toContain(
      "You have reached the end",
    );
    expect(next.article.content_blocks).toHaveLength(1);
  });
  it("deduplicates free-read and paywall analytics on repeat visits", async () => {
    await read(101, guest("b"));
    await read(101, guest("b"));
    await read(102, guest("b"));
    await read(102, guest("b"));
    const result = await db.query<{ event_type: string; n: number }>(
      "SELECT event_type,count(*)::int AS n FROM meeting_recap_events WHERE subject_key=$1 GROUP BY event_type",
      ["guest:" + guest("b")],
    );
    expect(
      Object.fromEntries(result.rows.map((x) => [x.event_type, x.n])),
    ).toEqual({ free_read: 1, paywall_view: 1 });
  });
  it("carries guest usage into the signed-in account without granting another free read", async () => {
    await read(103, guest("c"));
    const locked = await read(104, guest("c"), id(12));
    expect(locked.mode).toBe("locked");
    expect(locked.signedIn).toBe(true);
    expect((await read(103, guest("d"), id(12))).mode).toBe("free");
    expect((await read(105, guest("d"), id(12))).mode).toBe("locked");
  });
  it("unlocks both publications for the same paid account without spending a free grant", async () => {
    for (const n of [101, 102, 105, 106])
      expect((await read(n, guest("e"), id(13))).mode).toBe("subscriber");
    expect(
      (
        await db.query(
          "SELECT * FROM meeting_recap_reads WHERE subject_key=$1",
          ["user:" + id(13)],
        )
      ).rows,
    ).toHaveLength(0);
  });
  it("keeps editorial access unlimited", async () => {
    expect((await read(101, guest("f"), id(11))).mode).toBe("staff");
    expect((await read(105, guest("f"), id(11))).mode).toBe("staff");
  });
  it("applies changed allowance and pricing without rebuilding", async () => {
    await db.exec(
      "UPDATE meeting_recap_settings SET free_recaps=2,monthly_price_cents=799",
    );
    expect((await read(101, guest("g"))).mode).toBe("free");
    const second = await read(102, guest("g"));
    expect(second.mode).toBe("free");
    expect(second.settings.monthly_price_cents).toBe(799);
    expect((await read(103, guest("g"))).mode).toBe("locked");
    await db.exec(
      "UPDATE meeting_recap_settings SET free_recaps=1,monthly_price_cents=499",
    );
  });
  it("does not accept expired subscriptions", async () => {
    await db.query(
      "UPDATE meeting_recap_subscriptions SET paid_through=now()-interval '1 day' WHERE user_id=$1",
      [id(13)],
    );
    await read(101, guest("h"), id(13));
    expect((await read(102, guest("h"), id(13))).mode).toBe("locked");
    await db.query(
      "UPDATE meeting_recap_subscriptions SET paid_through=now()+interval '1 year' WHERE user_id=$1",
      [id(13)],
    );
  });
  it("blocks direct public body queries and RPC access while regular news and recap previews remain public", async () => {
    await db.exec("SET ROLE anon");
    try {
      expect(
        (
          await db.query(
            "SELECT id FROM articles WHERE sections @> ARRAY['meeting-recaps']",
          )
        ).rows,
      ).toHaveLength(0);
      expect(
        (
          await db.query(
            "SELECT id,content FROM articles WHERE slug='free-local-news-201'",
          )
        ).rows,
      ).toHaveLength(1);
      expect(
        (
          await db.query(
            "SELECT id FROM article_previews WHERE sections @> ARRAY['meeting-recaps']",
          )
        ).rows.length,
      ).toBeGreaterThan(0);
      await expect(read(101, guest("i"))).rejects.toThrow();
      await expect(
        db.query("SELECT * FROM meeting_recap_reads"),
      ).rejects.toThrow();
      await expect(
        db.exec(
          "INSERT INTO meeting_recap_subscriptions(user_id,status)VALUES('" +
            id(12) +
            "','active')",
        ),
      ).rejects.toThrow();
    } finally {
      await db.exec("RESET ROLE");
    }
  });
  it("counts a cross-posted copy as the same recap", async () => {
    await db.query(
      "INSERT INTO articles(id,tenant_id,title,slug,status,published_at,sections,meeting_date,meeting_town,recap_group_id,content)VALUES($1,$2,'Copy','copy','published',now()-interval '1 day',ARRAY['meeting-recaps'],'2026-10-17','Spring City',$3,'copy body')",
      [id(301), id(2), id(101)],
    );
    await read(101, guest("j"));
    const copy = await read(301, guest("j"));
    expect(copy.mode).toBe("free");
    expect(copy.used).toBe(1);
  });
  it("requires recap metadata and generates the same thumbnail template automatically", async () => {
    const row = (
      await db.query<{ image_url: string; use_featured_image: boolean }>(
        "SELECT image_url,use_featured_image FROM articles WHERE id=$1",
        [id(101)],
      )
    ).rows[0];
    expect(row.image_url).toBe(
      "/api/meeting-recaps/thumbnail?town=Spring%20City&date=2026-10-17&style=minimal",
    );
    expect(row.use_featured_image).toBe(true);
    expect(
      (
        await db.query<{ value: string }>(
          "SELECT recap_urlencode('Café & Town') AS value",
        )
      ).rows[0].value,
    ).toBe("Caf%C3%A9%20%26%20Town");
    await expect(
      db.query("UPDATE articles SET meeting_date=NULL WHERE id=$1", [id(101)]),
    ).rejects.toThrow("require a meeting date and town");
  });
});

describe("Production recap rollout and privileged boundaries", () => {
  it("closes the real owner-run published-article view bypass without changing its definition or public free news",async()=>{
    expect(legacyViewExposedRecap).toBe(true);
    expect((await db.query<{definition:string}>("SELECT pg_get_viewdef('public.published_articles'::regclass,true)AS definition")).rows[0].definition).toBe(originalPublishedViewDefinition);
    const options=(await db.query<{reloptions:string[]}>("SELECT reloptions FROM pg_class WHERE oid='public.published_articles'::regclass")).rows[0].reloptions;
    expect(options).toContain("security_invoker=true");expect(options).toContain("security_barrier=true");
    for(const[role,user]of[["anon",null],["authenticated",id(12)],["authenticated",id(13)]]as const) {
      expect((await asRole(role,user,"SELECT id,content,content_blocks FROM published_articles WHERE sections @> ARRAY['meeting-recaps']")).rows).toEqual([]);
      expect((await asRole(role,user,"SELECT id FROM published_articles WHERE id='"+id(201)+"'")).rows).toHaveLength(1);
    }
    expect((await asRole("authenticated",id(11),"SELECT id FROM published_articles WHERE id='"+id(101)+"'")).rows).toHaveLength(1);
    await db.query("UPDATE articles SET visibility='admin_only'WHERE id=$1",[id(104)]);
    try {
      expect((await asRole("anon",null,"SELECT id FROM published_articles WHERE id='"+id(104)+"'")).rows).toEqual([]);
      expect((await asRole("authenticated",id(11),"SELECT id FROM published_articles WHERE id='"+id(104)+"'")).rows).toHaveLength(1);
    }finally{await db.query("UPDATE articles SET visibility='public'WHERE id=$1",[id(104)]);}
  });
  it("keeps other publications' newsletter bodies restricted without granting readers access to tenant rows",async()=>{
    await db.query("INSERT INTO articles(id,tenant_id,title,slug,status,published_at,visibility,sections,content)VALUES($1,$2,'Pottstown newsletter','pottstown-newsletter','published',now()-interval '1 day','newsletter_subscribers',ARRAY['local'],'POTTSTOWN RESTRICTED BODY')",[id(401),id(3)]);
    await db.exec("UPDATE meeting_recap_settings SET articles_free=true;REVOKE SELECT ON tenants FROM anon,authenticated;");
    await db.query("UPDATE articles SET visibility='newsletter_subscribers'WHERE id IN($1,$2)",[id(201),id(202)]);
    try {
      await expect(asRole("anon",null,"SELECT id FROM tenants")).rejects.toThrow();
      for(const[role,user]of[["anon",null],["authenticated",id(12)]]as const) {
        expect((await asRole(role,user,"SELECT id FROM articles WHERE id IN('"+id(201)+"','"+id(202)+"')")).rows).toHaveLength(2);
        expect((await asRole(role,user,"SELECT id FROM articles WHERE id='"+id(401)+"'")).rows).toEqual([]);
        expect((await asRole(role,user,"SELECT id FROM published_articles WHERE id='"+id(401)+"'")).rows).toEqual([]);
        expect((await asRole(role,user,"SELECT id FROM published_articles WHERE id='"+id(203)+"'")).rows).toHaveLength(1);
      }
      await db.query("INSERT INTO tenant_newsletter_subscriptions(user_id,tenant_id,subscribed)VALUES($1,$2,true)",[id(12),id(3)]);
      expect((await asRole("authenticated",id(12),"SELECT id FROM published_articles WHERE id='"+id(401)+"'")).rows).toHaveLength(1);
    }finally{
      await db.exec("GRANT SELECT ON tenants TO anon,authenticated;");
      await db.query("UPDATE articles SET visibility='public'WHERE id IN($1,$2)",[id(201),id(202)]);
      await db.query("DELETE FROM articles WHERE id=$1",[id(401)]);
    }
  });
  it("preserves newsletter restrictions before rollout while recap bodies always remain private", async () => {
    await db.exec("UPDATE meeting_recap_settings SET enabled=false,articles_free=false");
    await db.query("UPDATE articles SET visibility='newsletter_subscribers' WHERE id=$1", [id(201)]);
    try {
      expect((await asRole("anon", null, "SELECT id FROM articles WHERE sections @> ARRAY['meeting-recaps']")).rows).toEqual([]);
      expect((await asRole("anon", null, "SELECT id FROM articles WHERE slug='free-local-news-201'")).rows).toEqual([]);
      await db.query("INSERT INTO tenant_newsletter_subscriptions(user_id,tenant_id,subscribed)VALUES($1,$2,true)ON CONFLICT(user_id,tenant_id)DO UPDATE SET subscribed=true", [id(12),id(1)]);
      expect((await asRole("authenticated", id(12), "SELECT id FROM articles WHERE slug='free-local-news-201'")).rows).toHaveLength(1);
      expect((await asRole("authenticated", id(12), "SELECT id FROM articles WHERE sections @> ARRAY['meeting-recaps']")).rows).toEqual([]);
      await db.exec("UPDATE meeting_recap_settings SET articles_free=true");
      expect((await asRole("anon", null, "SELECT id FROM articles WHERE slug='free-local-news-201'")).rows).toHaveLength(1);
      // Pausing purchases does not revoke existing reader access.
      expect((await read(101, guest("pause"),id(13))).mode).toBe("subscriber");
    } finally {
      await db.exec("UPDATE meeting_recap_settings SET enabled=true,articles_free=true");
      await db.query("UPDATE articles SET visibility='public' WHERE id=$1", [id(201)]);
    }
  });
  it("blocks browser writes and administrative RPC calls, even for a signed-in owner", async () => {
    for (const [role,user] of [["anon",null],["authenticated",id(12)],["authenticated",id(11)]] as const) {
      await expect(asRole(role,user,"UPDATE meeting_recap_settings SET free_recaps=99")).rejects.toThrow();
      await expect(asRole(role,user,"SELECT get_meeting_recap_analytics()")).rejects.toThrow();
      await expect(asRole(role,user,"SELECT * FROM meeting_recap_billing_events")).rejects.toThrow();
      await expect(asRole(role,user,"SELECT * FROM meeting_recap_customers")).rejects.toThrow();
      await expect(asRole(role,user,"SELECT claim_meeting_recap_checkout('"+id(12)+"',false,'price_test','"+id(501)+"')")).rejects.toThrow();
    }
  });
  it("refuses invalid meter identities, drafts, future articles and admin-only bodies", async () => {
    await expect(read(101,"g".repeat(64))).rejects.toThrow("Invalid reader");
    await expect(read(101,guest("nonexistent"),id(999))).rejects.toThrow("Invalid reader");
    for (const change of ["status='draft'","published_at=now()+interval '1 day'","visibility='admin_only'"]) {
      await db.exec("BEGIN");
      try {
        await db.exec("UPDATE articles SET "+change+" WHERE id='"+id(104)+"'");
        await expect(read(104,guest("restricted"),id(12))).rejects.toThrow("Recap not found");
      } finally { await db.exec("ROLLBACK"); }
    }
  });
  it("redacts legacy body and editorial metadata from a locked response", async () => {
    await db.query("UPDATE articles SET updated_by=$1,content='PRIVATE LEGACY BODY',content_blocks=$2 WHERE id=$3", [id(11),[
      {id:"opening",type:"text",order:0,content:"Public opening"},
      {id:"private",type:"text",order:1,content:"PRIVATE LATER BLOCK"},
    ],id(104)]);
    try {
      await read(101,guest("redaction"));
      const response=await read(104,guest("redaction"));
      expect(response.mode).toBe("locked");
      expect(response.article.content).toBe("Public opening");
      expect(JSON.stringify(response)).not.toContain("PRIVATE");
      expect(response.article).not.toHaveProperty("updated_by");
      expect(response.article).not.toHaveProperty("scheduled_for");
    } finally {
      // Other fixtures do not rely on this body; keep a normal editable shape.
      await db.query("UPDATE articles SET content='Local sample',content_blocks=$1 WHERE id=$2", [[{id:"text",type:"text",order:0,content:"Local sample"}],id(104)]);
    }
  });
  it("does not overspend the meter when callers request different recaps together", async () => {
    const responses=await Promise.all([101,102,103,104].map(n=>read(n,guest("simultaneous"))));
    expect(responses.filter(r=>r.mode==="free")).toHaveLength(1);
    expect(responses.filter(r=>r.mode==="locked")).toHaveLength(3);
    expect((await db.query("SELECT * FROM meeting_recap_reads WHERE subject_key=$1",["guest:"+guest("simultaneous")])).rows).toHaveLength(1);
  });
  it("stitches duplicate anonymous/account events without retaining a second tracked reader", async () => {
    await db.query("INSERT INTO auth.users(id,email)VALUES($1,'merged@local.press')",[id(34)]);
    await read(101,guest("merge-repeat-anon"));
    await read(101,guest("merge-repeat-account"),id(34));
    await read(102,guest("merge-repeat-anon"),id(34));
    expect((await db.query("SELECT * FROM meeting_recap_events WHERE subject_key=$1",["guest:"+guest("merge-repeat-anon")])).rows).toHaveLength(0);
    expect((await db.query("SELECT * FROM meeting_recap_events WHERE subject_key=$1 AND event_type='free_read'",["user:"+id(34)])).rows).toHaveLength(1);
    expect((await db.query("SELECT * FROM meeting_recap_reads WHERE subject_key=$1",["user:"+id(34)])).rows).toHaveLength(1);
  });
  it("uses a version fence for settings and clears old Stripe prices when the amount changes", async () => {
    const before=(await db.query<{version:number}>("SELECT version FROM meeting_recap_settings")).rows[0];
    const sql="SELECT update_meeting_recap_settings($1,699,1,'news@dpjmedia.com','An editorially reviewed recap; please consult official minutes.',true,false,'prod_test','price_test') AS settings";
    const updated=(await db.query<{settings:{version:number;monthly_price_cents:number;stripe_price_id:string}}>(sql,[before.version])).rows[0].settings;
    expect(updated.version).toBe(Number(before.version)+1);
    expect(updated.stripe_price_id).toBe("price_test");
    await expect(db.query(sql,[before.version])).rejects.toThrow("Recap settings changed");
    const cleared=(await db.query<{settings:{stripe_price_id:null}}>("SELECT update_meeting_recap_settings($1,499,1,'news@dpjmedia.com','An editorially reviewed recap; please consult official minutes.') AS settings",[updated.version])).rows[0].settings;
    expect(cleared.stripe_price_id).toBeNull();
  });
  it("reapplies the production migration without deleting settings, existing reads or entitlements", async () => {
    const before=(await db.query("SELECT count(*) AS n FROM meeting_recap_reads")).rows;
    await db.exec(await readFile(new URL("../supabase/migrations/20261025000000_meeting_recaps.sql",import.meta.url),"utf8"));
    expect((await db.query("SELECT count(*) AS n FROM meeting_recap_reads")).rows).toEqual(before);
    expect((await read(101,guest("migration"),id(13))).mode).toBe("subscriber");
  });
});

type BillingInput = {
  event:string;created?:number;user?:string;subscription?:string;customer?:string;price?:string;
  status?:string;paidThrough?:string|null;cancelAtEnd?:boolean;livemode?:boolean;syncAttempt?:string;
};
async function applyBilling(input:BillingInput) {
  return (await db.query<{result:{applied:boolean;duplicate:boolean;stale:boolean;modeMismatch?:boolean}}>(
    "SELECT apply_meeting_recap_subscription($1,$2,$3,$4,$5,$6,$7,$8,$9,NULL,$10,$11,$12) AS result",
    [input.event,input.created??100,input.user??id(30),input.subscription??"sub_recap_30",input.customer??"cus_recap_30",input.price??"price_recap",input.status??"active",input.paidThrough===undefined?new Date(Date.now()+86400000).toISOString():input.paidThrough,input.cancelAtEnd??false,id(1),input.livemode??false,input.syncAttempt??null],
  )).rows[0].result;
}
describe("Atomic Stripe entitlement reconciliation", () => {
  beforeAll(async()=>{
    for (const n of [30,31,32,33]) await db.query("INSERT INTO auth.users(id,email)VALUES($1,$2)",[id(n),`billing${n}@local.press`]);
  });
  it("deduplicates replayed events and counts one conversion per paid subscription", async()=>{
    expect((await applyBilling({event:"evt_paid_30"})).applied).toBe(true);
    expect((await applyBilling({event:"evt_paid_30"})).duplicate).toBe(true);
    expect((await applyBilling({event:"evt_renewed_30",created:200})).applied).toBe(true);
    expect((await db.query("SELECT * FROM meeting_recap_events WHERE stripe_subscription_id='sub_recap_30' AND event_type='subscription_completed'")).rows).toHaveLength(1);
    expect((await read(105,guest("billing"),id(30))).mode).toBe("subscriber");
  });
  it("ignores out-of-order events and preserves paid access until a scheduled cancellation ends", async()=>{
    expect((await applyBilling({event:"evt_cancel_scheduled",created:300,cancelAtEnd:true})).applied).toBe(true);
    expect((await read(106,guest("billing"),id(30))).mode).toBe("subscriber");
    expect((await applyBilling({event:"evt_old_cancel",created:150,status:"canceled"})).stale).toBe(true);
    expect((await read(107,guest("billing"),id(30))).mode).toBe("subscriber");
    expect((await applyBilling({event:"evt_ended",created:400,status:"canceled",paidThrough:new Date(Date.now()-1000).toISOString()})).applied).toBe(true);
    await read(101,guest("billing"),id(30));
    expect((await read(102,guest("billing"),id(30))).mode).toBe("locked");
  });
  it("does not let an ended older subscription revoke a replacement subscription", async()=>{
    await applyBilling({event:"evt_replaced",created:500,subscription:"sub_recap_replacement"});
    expect((await applyBilling({event:"evt_old_deleted",created:501,status:"canceled",subscription:"sub_recap_30"})).stale).toBe(true);
    expect((await read(106,guest("replacement"),id(30))).mode).toBe("subscriber");
  });
  it("isolates test and live entitlements and stores customer IDs separately by mode", async()=>{
    expect((await applyBilling({event:"evt_live_wrong_mode",created:600,livemode:true})).modeMismatch).toBe(true);
    await db.exec("UPDATE meeting_recap_settings SET billing_livemode=true");
    try {
      await read(101,guest("live-mode"),id(13));
      expect((await read(102,guest("live-mode"),id(13))).mode).toBe("locked");
      expect((await applyBilling({event:"evt_real_live",created:700,subscription:"sub_recap_live",customer:"cus_live_30",livemode:true})).applied).toBe(true);
      expect((await read(106,guest("live-mode"),id(30))).mode).toBe("subscriber");
      expect((await applyBilling({event:"evt_delayed_test",created:800,status:"canceled"})).modeMismatch).toBe(true);
      expect((await read(107,guest("live-mode"),id(30))).mode).toBe("subscriber");
      expect((await db.query("SELECT * FROM meeting_recap_customers WHERE user_id=$1",[id(30)])).rows).toHaveLength(2);
    } finally {await db.exec("UPDATE meeting_recap_settings SET billing_livemode=false");}
  });
  it("does not count trials as paid conversions and rejects invalid event data atomically", async()=>{
    await applyBilling({event:"evt_trial",user:id(31),subscription:"sub_trial",customer:"cus_trial",status:"trialing"});
    expect((await read(105,guest("trial"),id(31))).mode).toBe("subscriber");
    expect((await db.query("SELECT * FROM meeting_recap_events WHERE stripe_subscription_id='sub_trial'")).rows).toHaveLength(0);
    await expect(applyBilling({event:"evt_invalid",status:"arbitrary"})).rejects.toThrow("Invalid recap subscription");
    expect((await db.query("SELECT * FROM meeting_recap_billing_events WHERE event_id='evt_invalid'")).rows).toHaveLength(0);
  });
});

describe("Checkout leases and durable checkout recovery",()=>{
  async function claim(attempt:number,price="price_checkout") {
    return (await db.query<{result:{attempt_id:string;price_id:string;claimed:boolean;session_id:string|null;attempt_created_at:string}}>(
      "SELECT claim_meeting_recap_checkout($1,false,$2,$3)AS result",[id(32),price,id(attempt)],
    )).rows[0].result;
  }
  it("allows one claimant and keeps the same attempt after an uncertain Stripe response",async()=>{
    const first=await claim(501);
    expect(first.claimed).toBe(true);
    expect((await claim(502)).claimed).toBe(false);
    await db.query("UPDATE meeting_recap_checkouts SET lease_expires_at=now()-interval '1 second'WHERE user_id=$1",[id(32)]);
    const retry=await claim(503,"price_changed");
    expect(retry.claimed).toBe(true);
    expect(retry.attempt_id).toBe(first.attempt_id);
    expect(retry.price_id).toBe("price_checkout");
    expect(retry.attempt_created_at).toBe(first.attempt_created_at);
  });
  it("reuses the open checkout, finalizes idempotently and refuses a second session",async()=>{
    const args=[id(32),id(501),"cs_test_recap","https://checkout.stripe.com/c/pay/cs_test_recap",new Date(Date.now()+3600000).toISOString()];
    const sql="SELECT complete_meeting_recap_checkout($1,false,$2,$3,$4,$5)";
    await db.query(sql,args);await db.query(sql,args);
    const result=await claim(504,"price_changed");
    expect(result.session_id).toBe("cs_test_recap");expect(result.claimed).toBe(false);
    await expect(db.query(sql,[id(32),id(501),"cs_different",args[3],args[4]])).rejects.toThrow("Checkout session changed");
    await db.query("UPDATE meeting_recap_checkouts SET expires_at=now()-interval '1 second'WHERE user_id=$1",[id(32)]);
    const expired=await claim(505,"price_changed");
    expect(expired.attempt_id).toBe(id(505));expect(expired.price_id).toBe("price_changed");expect(expired.claimed).toBe(true);
  });
});

describe("Historical recap analytics",()=>{
  it("aggregates more than 5000 rows with unique readers, tenant isolation, dates and conversion modes",async()=>{
    await db.query("INSERT INTO meeting_recap_events(event_type,subject_key,tenant_id,created_at)SELECT 'subscribe_click','history:'||(n%500)::text,$1,'2025-01-01'::timestamptz FROM generate_series(1,6001)n",[id(1)]);
    await db.query("INSERT INTO meeting_recap_events(event_type,subject_key,tenant_id,created_at)VALUES('subscribe_click','history:other',$1,'2025-01-01')",[id(2)]);
    const sql="SELECT get_meeting_recap_analytics($1,'2025-01-01','2025-01-02')AS result";
    type Stats={totals:{subscribe_click:number};events:{subscribe_click:number};unique_readers:number};
    const scoped=(await db.query<{result:Stats}>(sql,[id(1)])).rows[0].result;
    expect(scoped.totals.subscribe_click).toBe(500);expect(scoped.events.subscribe_click).toBe(6001);expect(scoped.unique_readers).toBe(500);
    const network=(await db.query<{result:Stats}>(sql,[null])).rows[0].result;
    expect(network.events.subscribe_click).toBe(6002);expect(network.unique_readers).toBe(501);
    const all=(await db.query<{result:{subscription_completions:{test:number;live:number;local:number}}}>("SELECT get_meeting_recap_analytics()AS result")).rows[0].result;
    expect(all.subscription_completions.test).toBeGreaterThanOrEqual(2);expect(all.subscription_completions.live).toBe(1);
  });
});

describe("Canonical subscription synchronization leases",()=>{
  async function claim(attempt:number) {
    return (await db.query<{claimed:boolean}>("SELECT claim_meeting_recap_sync($1,false,$2)AS claimed",[id(33),id(attempt)])).rows[0].claimed;
  }
  it("serializes Stripe reads and rejects a worker whose lease expired or was replaced",async()=>{
    expect(await claim(601)).toBe(true);
    expect(await claim(602)).toBe(false);
    expect((await applyBilling({event:"evt_canonical_initial",created:10000,user:id(33),subscription:"sub_canonical",customer:"cus_canonical",syncAttempt:id(601)})).applied).toBe(true);
    await db.query("UPDATE meeting_recap_sync_leases SET expires_at=now()-interval '1 second'WHERE user_id=$1",[id(33)]);
    await expect(applyBilling({event:"evt_expired_worker",created:11000,user:id(33),subscription:"sub_canonical",customer:"cus_canonical",syncAttempt:id(601)})).rejects.toThrow("synchronization lease expired");
    expect(await claim(602)).toBe(true);
    // A finally block from the older worker cannot release the replacement lease.
    await db.query("SELECT release_meeting_recap_sync($1,false,$2)",[id(33),id(601)]);
    await expect(applyBilling({event:"evt_replaced_worker",created:11000,user:id(33),subscription:"sub_canonical",customer:"cus_canonical",syncAttempt:id(601)})).rejects.toThrow("synchronization lease expired");
    expect((await db.query("SELECT * FROM meeting_recap_billing_events WHERE event_id IN('evt_expired_worker','evt_replaced_worker')")).rows).toHaveLength(0);
  });
  it("accepts freshly retrieved canonical state even when the triggering webhook is older than an account refresh",async()=>{
    expect((await applyBilling({event:"evt_canonical_old_trigger",created:9000,user:id(33),subscription:"sub_canonical",customer:"cus_canonical",status:"canceled",syncAttempt:id(602)})).applied).toBe(true);
    expect((await db.query<{status:string;last_event_created:number}>("SELECT status,last_event_created FROM meeting_recap_subscriptions WHERE user_id=$1",[id(33)])).rows[0]).toMatchObject({status:"canceled",last_event_created:10000});
    // Unserialized legacy callers still cannot roll the timestamp fence backward.
    expect((await applyBilling({event:"evt_unserialized_old",created:8000,user:id(33),subscription:"sub_canonical",customer:"cus_canonical"})).stale).toBe(true);
    await db.query("SELECT release_meeting_recap_sync($1,false,$2)",[id(33),id(602)]);
    expect((await db.query("SELECT * FROM meeting_recap_sync_leases WHERE user_id=$1",[id(33)])).rows).toHaveLength(0);
  });
});

describe("Account deletion and checkout fencing",()=>{
  beforeAll(async()=>{
    for(const n of [35,36,37]) await db.query("INSERT INTO auth.users(id,email)VALUES($1,$2)",[id(n),`deletion${n}@local.press`]);
  });
  async function begin(user:number,attempt:number) {
    return (await db.query<{result:{ok:boolean;reason?:string}}>("SELECT begin_meeting_recap_account_deletion($1,$2)AS result",[id(user),id(attempt)])).rows[0].result;
  }
  it("prevents a checkout claim after deletion begins and releases only the matching attempt",async()=>{
    expect((await begin(35,701)).ok).toBe(true);
    expect((await begin(35,701)).ok).toBe(true);
    expect(await begin(35,702)).toMatchObject({ok:false,reason:"deletion_in_progress"});
    await expect(db.query("SELECT claim_meeting_recap_checkout($1,false,'price_deletion',$2)",[id(35),id(703)])).rejects.toThrow("Account deletion is in progress");
    await db.query("SELECT abort_meeting_recap_account_deletion($1,$2)",[id(35),id(702)]);
    expect((await db.query("SELECT * FROM meeting_recap_account_closures WHERE user_id=$1",[id(35)])).rows).toHaveLength(1);
    await db.query("SELECT abort_meeting_recap_account_deletion($1,$2)",[id(35),id(701)]);
    expect((await db.query<{result:{claimed:boolean}}>("SELECT claim_meeting_recap_checkout($1,false,'price_deletion',$2)AS result",[id(35),id(703)])).rows[0].result.claimed).toBe(true);
  });
  it("blocks deletion if a concurrent checkout already claimed the account, even after its lease expired",async()=>{
    expect(await begin(35,704)).toMatchObject({ok:false,reason:"checkout_pending"});
    await db.query("UPDATE meeting_recap_checkouts SET lease_expires_at=now()-interval '1 day'WHERE user_id=$1",[id(35)]);
    expect(await begin(35,704)).toMatchObject({ok:false,reason:"checkout_pending"});
    await db.query("SELECT complete_meeting_recap_checkout($1,false,$2,'cs_expired_deletion','https://checkout.stripe.com/expired',now()-interval '1 minute')",[id(35),id(703)]);
    expect((await begin(35,704)).ok).toBe(true);
    await db.query("DELETE FROM auth.users WHERE id=$1",[id(35)]);
    expect((await db.query("SELECT * FROM meeting_recap_account_closures WHERE user_id=$1",[id(35)])).rows).toHaveLength(0);
  });
  it("requires a subscription to end before deleting its account mapping",async()=>{
    await db.query("INSERT INTO meeting_recap_subscriptions(user_id,status,paid_through)VALUES($1,'active',now()+interval '1 day')",[id(36)]);
    expect(await begin(36,705)).toMatchObject({ok:false,reason:"subscription_active"});
    expect((await db.query("SELECT * FROM meeting_recap_account_closures WHERE user_id=$1",[id(36)])).rows).toHaveLength(0);
    await db.query("UPDATE meeting_recap_subscriptions SET status='canceled'WHERE user_id=$1",[id(36)]);
    expect((await begin(36,705)).ok).toBe(true);
  });
  it("keeps account-closure state and RPCs service-only",async()=>{
    for(const[role,user]of[["anon",null],["authenticated",id(11)]]as const) {
      await expect(asRole(role,user,"SELECT * FROM meeting_recap_account_closures")).rejects.toThrow();
      await expect(asRole(role,user,"SELECT begin_meeting_recap_account_deletion('"+id(37)+"','"+id(706)+"')")).rejects.toThrow();
      await expect(asRole(role,user,"SELECT abort_meeting_recap_account_deletion('"+id(36)+"','"+id(705)+"')")).rejects.toThrow();
    }
  });
});
