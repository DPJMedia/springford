import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(()=>({
  trace:[] as string[],current:vi.fn(),owner:vi.fn(),avatar:vi.fn(),subscription:vi.fn(),checkouts:vi.fn(),
  remove:vi.fn(),appDelete:vi.fn(),authDelete:vi.fn(),adminRpc:vi.fn(),adminFactory:vi.fn(),serverFrom:vi.fn(),adminFrom:vi.fn(),
}));
vi.mock("@/lib/supabase/server",()=>({createClient:async()=>({auth:{getUser:mocks.current},from:mocks.serverFrom,storage:{from:()=>({remove:mocks.remove})},rpc:mocks.appDelete})}));
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:mocks.adminFactory}));
import { POST } from "../app/api/admin/delete-user/route";

const target="20000000-0000-4000-8000-000000000001";
function request() {return new NextRequest("http://localhost:3310/api/admin/delete-user",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({userId:target})});}
function untouched() {
  expect(mocks.avatar).not.toHaveBeenCalled();expect(mocks.remove).not.toHaveBeenCalled();
  expect(mocks.appDelete).not.toHaveBeenCalled();expect(mocks.authDelete).not.toHaveBeenCalled();
}
beforeEach(()=>{
  vi.clearAllMocks();mocks.trace.length=0;
  vi.spyOn(console,"error").mockImplementation(()=>{});
  mocks.current.mockImplementation(async()=>{mocks.trace.push("auth");return{data:{user:{id:"owner"}}};});
  mocks.owner.mockImplementation(async()=>{mocks.trace.push("owner");return{data:{is_super_admin:true},error:null};});
  mocks.avatar.mockImplementation(async()=>{mocks.trace.push("avatar");return{data:{avatar_url:"https://storage.example/avatar.jpg"},error:null};});
  mocks.subscription.mockImplementation(async()=>{mocks.trace.push("subscription");return{data:null,error:null};});
  mocks.checkouts.mockImplementation(async()=>{mocks.trace.push("checkouts");return{data:[],error:null};});
  mocks.remove.mockImplementation(async()=>{mocks.trace.push("remove-avatar");return{error:null};});
  mocks.appDelete.mockImplementation(async()=>{mocks.trace.push("app-delete");return{error:null};});
  mocks.authDelete.mockImplementation(async()=>{mocks.trace.push("auth-delete");return{error:null};});
  mocks.adminRpc.mockImplementation(async(name:string)=>{mocks.trace.push(name==="begin_meeting_recap_account_deletion"?"begin":"abort");return{data:name==="begin_meeting_recap_account_deletion"?{ok:true}:null,error:null};});
  mocks.serverFrom.mockImplementation(()=>({select:(field:string)=>{const query={eq:()=>query,single:field==="is_super_admin"?mocks.owner:mocks.avatar};return query;}}));
  mocks.adminFrom.mockImplementation((table:string)=>{
    if(table==="meeting_recap_subscriptions") {const query={select:()=>query,eq:()=>query,maybeSingle:mocks.subscription};return query;}
    if(table==="meeting_recap_checkouts") {
      const query={select:()=>query,eq:()=>query,then:(yes:(value:unknown)=>unknown,no:(error:unknown)=>unknown)=>mocks.checkouts().then(yes,no)};return query;
    }
    throw new Error("Unexpected billing lookup");
  });
  mocks.adminFactory.mockReturnValue({from:mocks.adminFrom,rpc:mocks.adminRpc,auth:{admin:{deleteUser:mocks.authDelete}}});
});
afterEach(()=>vi.restoreAllMocks());

describe("Account deletion preserves Meeting Recaps billing ownership",()=>{
  it("authorizes the super-admin before any privileged billing lookup",async()=>{
    mocks.current.mockResolvedValue({data:{user:null}});
    expect((await POST(request())).status).toBe(401);expect(mocks.adminFactory).not.toHaveBeenCalled();untouched();
    mocks.current.mockResolvedValue({data:{user:{id:"reader"}}});mocks.owner.mockResolvedValue({data:{is_super_admin:false}});
    expect((await POST(request())).status).toBe(403);expect(mocks.adminFactory).not.toHaveBeenCalled();untouched();
  });
  it("blocks every nonterminal subscription before avatar or account removal",async()=>{
    for(const status of ["active","trialing","past_due","unpaid","incomplete","paused"]) {
      mocks.subscription.mockResolvedValue({data:{status},error:null});
      const response=await POST(request());expect(response.status).toBe(409);
      expect(await response.json()).toEqual({error:"Cancel Meeting Recaps billing before deleting this account."});
      untouched();expect(mocks.adminRpc).not.toHaveBeenCalled();
    }
  });
  it("blocks open or uncertain checkouts, including an expired lease with an unknown session",async()=>{
    for(const checkout of [
      {session_id:"cs_open",expires_at:new Date(Date.now()+3600000).toISOString()},
      {session_id:null,expires_at:null},
      {session_id:null,expires_at:new Date(Date.now()-3600000).toISOString()},
      {session_id:"cs_unknown",expires_at:"invalid"},
    ]) {
      mocks.checkouts.mockResolvedValue({data:[checkout],error:null});
      const response=await POST(request());expect(response.status).toBe(409);
      expect((await response.json()).error).toContain("Finish or expire");untouched();
    }
  });
  it("fences a clean account before the existing avatar/app/Auth deletion flow",async()=>{
    const response=await POST(request());expect(response.status).toBe(200);expect(await response.json()).toEqual({success:true});
    expect(mocks.trace).toEqual(["auth","owner","subscription","checkouts","begin","avatar","remove-avatar","app-delete","auth-delete"]);
    expect(mocks.adminRpc).toHaveBeenCalledWith("begin_meeting_recap_account_deletion",{p_user:target,p_attempt:expect.any(String)});
    expect(mocks.appDelete).toHaveBeenCalledWith("delete_user_as_admin",{user_id_to_delete:target});
  });
  it("allows terminal subscriptions and known expired sessions without canceling billing",async()=>{
    for(const status of ["canceled","incomplete_expired"]) {
      mocks.subscription.mockResolvedValue({data:{status},error:null});
      mocks.checkouts.mockResolvedValue({data:[{session_id:"cs_expired",expires_at:new Date(Date.now()-3600000).toISOString()}],error:null});
      expect((await POST(request())).status).toBe(200);
    }
    expect(mocks.authDelete).toHaveBeenCalledTimes(2);
    expect(mocks.adminFrom.mock.calls.every(([table])=>["meeting_recap_subscriptions","meeting_recap_checkouts"].includes(table))).toBe(true);
  });
  it("retains legacy deletion only when both recap tables genuinely do not exist",async()=>{
    for(const code of ["PGRST205","42P01"]) {
      mocks.subscription.mockResolvedValue({data:null,error:{code}});mocks.checkouts.mockResolvedValue({data:null,error:{code}});
      expect((await POST(request())).status).toBe(200);
    }
    expect(mocks.adminRpc).not.toHaveBeenCalled();expect(mocks.authDelete).toHaveBeenCalledTimes(2);
  });
  it("fails closed for transient/permission lookup errors and a missing deletion fence",async()=>{
    mocks.subscription.mockResolvedValueOnce({data:null,error:{code:"57014"}});
    expect((await POST(request())).status).toBe(503);untouched();
    mocks.checkouts.mockResolvedValueOnce({data:null,error:{code:"42501"}});
    expect((await POST(request())).status).toBe(503);untouched();
    mocks.subscription.mockRejectedValueOnce(new Error("connection unavailable"));
    expect((await POST(request())).status).toBe(503);untouched();
    mocks.adminRpc.mockResolvedValueOnce({data:null,error:{code:"PGRST202"}});
    expect((await POST(request())).status).toBe(503);untouched();
  });
  it("handles a checkout race detected atomically after the initial lookups",async()=>{
    mocks.adminRpc.mockResolvedValue({data:{ok:false,reason:"checkout_pending"},error:null});
    const response=await POST(request());expect(response.status).toBe(409);untouched();
    expect((await response.json()).error).toContain("Finish or expire");
  });
  it("releases only its own fence if a read fails before any data removal",async()=>{
    mocks.avatar.mockRejectedValue(new Error("profile read interrupted"));
    expect((await POST(request())).status).toBe(503);
    const begin=mocks.adminRpc.mock.calls[0][1];
    expect(mocks.adminRpc).toHaveBeenCalledWith("abort_meeting_recap_account_deletion",begin);
    expect(mocks.remove).not.toHaveBeenCalled();expect(mocks.appDelete).not.toHaveBeenCalled();expect(mocks.authDelete).not.toHaveBeenCalled();
  });
  it("keeps the fence and reports an unfinished deletion if Auth removal fails",async()=>{
    mocks.authDelete.mockResolvedValue({error:{message:"provider unavailable"}});
    const response=await POST(request());expect(response.status).toBe(503);
    expect((await response.json()).error).toContain("finish account cleanup");
    expect(mocks.adminRpc).toHaveBeenCalledTimes(1);expect(mocks.appDelete).toHaveBeenCalled();
  });
  it("keeps the fence after an uncertain destructive application request",async()=>{
    mocks.appDelete.mockRejectedValue(new Error("network response lost"));
    expect((await POST(request())).status).toBe(503);
    expect(mocks.adminRpc).toHaveBeenCalledTimes(1);expect(mocks.authDelete).not.toHaveBeenCalled();
  });
});
