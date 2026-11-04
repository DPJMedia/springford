import { PGlite } from "@electric-sql/pglite";
import { beforeAll, afterAll, describe, it, expect } from "vitest";
import { readFile } from "node:fs/promises";
import { initializeLocalDatabase } from "../scripts/recaps-local-schema.mjs";

const db = new PGlite();
let committed: string;
let approved: string;
const publication = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12,"0")}`;
async function run(sql: string) {
  try { return await db.exec(sql); }
  catch (error) { await db.exec("ROLLBACK"); throw error; }
}
async function settings() {
  return (await db.query<{enabled:boolean;articles_free:boolean;billing_livemode:boolean;stripe_product_id:string|null;stripe_price_id:string|null;version:number}>("SELECT * FROM meeting_recap_settings WHERE id='network'")).rows[0];
}
beforeAll(async()=>{
  await initializeLocalDatabase(db,(value:string)=>value);
  // Production uses this slug; the local preview intentionally retains its alias.
  await db.query("UPDATE tenants SET slug='phoenixville-press' WHERE id=$1",[publication(2)]);
  committed = await readFile(new URL("../supabase/rollout/meeting_recaps_enable.sql",import.meta.url),"utf8");
  approved = committed
    .replace("'NOT_AUTHORIZED'","'code-deployed-and-owner-approved'")
    .replace("'REPLACE_WITH_VERIFIED_DEPLOYED_COMMIT'","'"+"a".repeat(40)+"'")
    .replace("'REPLACE_WITH_test_OR_live'","'test'")
    .replace("'REPLACE_WITH_VERIFIED_PRODUCT_ID'","'prod_Rollout'")
    .replace("'REPLACE_WITH_VERIFIED_PRICE_ID'","'price_Rollout'");
});
afterAll(async()=>db.close());

describe("Guarded operational release SQL",()=>{
  it("fails closed as committed without changing publication or reader data",async()=>{
    const before=await settings();
    const tenants=(await db.query("SELECT slug,section_config FROM tenants ORDER BY slug")).rows;
    await expect(run(committed)).rejects.toThrow("Release is not authorized");
    expect(await settings()).toEqual(before);
    expect((await db.query("SELECT slug,section_config FROM tenants ORDER BY slug")).rows).toEqual(tenants);
  });
  it("preserves section order, metadata and other tenants while enabling the reviewed catalog atomically",async()=>{
    await db.query("UPDATE tenants SET section_config=$1 WHERE id=$2",[[{slug:"hero",label:"Hero"},{slug:"limerick",label:"Limerick",layout:"custom"}],publication(1)]);
    const phoenix={sections:[{slug:"phoenixville",label:"Phoenixville"},{slug:"meeting-recaps",label:"Draft recaps",keep:"yes"}],facebook_url:"https://facebook.example/local",extra:{preserve:true}};
    await db.query("UPDATE tenants SET section_config=$1 WHERE id=$2",[phoenix,publication(2)]);
    const other=(await db.query("SELECT section_config FROM tenants WHERE id=$1",[publication(3)])).rows;
    await db.exec("UPDATE meeting_recap_settings SET enabled=false,articles_free=false");
    await run(approved);
    const rows=(await db.query<{slug:string;section_config:unknown}>("SELECT slug,section_config FROM tenants WHERE id IN($1,$2)ORDER BY slug",[publication(1),publication(2)])).rows;
    expect(rows.find(t=>t.slug==="spring-ford")?.section_config).toEqual([{slug:"hero",label:"Hero"},{slug:"limerick",label:"Limerick",layout:"custom"},{slug:"meeting-recaps",label:"Meeting Recaps"}]);
    expect(rows.find(t=>t.slug==="phoenixville-press")?.section_config).toEqual({...phoenix,sections:[phoenix.sections[0],{...phoenix.sections[1],label:"Meeting Recaps"}]});
    expect((await db.query("SELECT section_config FROM tenants WHERE id=$1",[publication(3)])).rows).toEqual(other);
    expect(await settings()).toMatchObject({enabled:false,articles_free:true,billing_livemode:false,stripe_product_id:"prod_Rollout",stripe_price_id:"price_Rollout"});
    const again=await settings();await run(approved);expect(await settings()).toEqual(again);
    expect((await db.query("SELECT * FROM meeting_recap_subscriptions")).rows).toHaveLength(1);
  });
  it("rolls back every publication change when an unexpected configuration is encountered",async()=>{
    await db.query("UPDATE tenants SET section_config=$1 WHERE id=$2",[{unexpected:"do not replace"},publication(1)]);
    await db.query("UPDATE tenants SET section_config=$1 WHERE id=$2",[{sections:[{slug:"phoenixville",label:"Phoenixville"}],facebook_url:"https://facebook.example/local"},publication(2)]);
    const before=(await db.query("SELECT slug,section_config FROM tenants ORDER BY slug")).rows;
    const cfg=await settings();
    await expect(run(approved)).rejects.toThrow("Unrecognized section configuration");
    expect((await db.query("SELECT slug,section_config FROM tenants ORDER BY slug")).rows).toEqual(before);
    expect(await settings()).toEqual(cfg);
  });
  it("refuses a mode switch that would strand active entitlements",async()=>{
    await expect(run(approved.replace("meeting_recaps.billing_mode='test'","meeting_recaps.billing_mode='live'"))).rejects.toThrow("Active entitlements exist in the other billing mode");
    expect((await settings()).billing_livemode).toBe(false);
  });
});
