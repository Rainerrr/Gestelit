import { beforeEach,describe,expect,it,vi } from "vitest";
const state=vi.hoisted(()=>({calls:[] as unknown[][],queries:[] as unknown[][][],rows:new Map<string,unknown[]>()}));
vi.mock("@/lib/supabase/client",()=>({createServiceSupabase:()=>({from:(table:string)=>{
 state.calls.push(["from",table]);
 const own:unknown[][]=[["from",table]];state.queries.push(own);
 const q:Record<string,unknown>={then:(resolve:(r:unknown)=>unknown)=>{
  const ownQuery=own.some((c)=>c[0]==="eq"&&c[1]==="account_manager_sales_user_id");
  const keyTier=own.some((c)=>c[0]==="or"&&String(c[1]).includes("_search_key"));
  const data=keyTier?[]:state.rows.get(ownQuery?"own":"other")??[];
  return Promise.resolve(resolve({data,count:data.length,error:null}));
 }};
 for(const method of ["select","eq","order","range","or"]){q[method]=(...args:unknown[])=>{state.calls.push([method,...args]);own.push([method,...args]);return q;};}return q;
}})}));
import {fetchSalesDormantClients,fetchSalesPortfolioClients,fetchSalesUserClients} from "@/lib/data/sales-log";
describe("personal customer scope (revenue and dormancy stay owner-only)",()=>{
 beforeEach(()=>{state.calls=[];state.queries=[];state.rows=new Map();});
 for(const [name,run] of [["portfolio",fetchSalesPortfolioClients],["dormant queue",fetchSalesDormantClients]] as const){
  it(`${name} stays empty instead of borrowing another user's matching display name`,async()=>{
   await run({salesUserId:"rep-id",salesperson:"Shared display name"});
   expect(state.calls.filter((c)=>c[0]==="from")).toHaveLength(1);
   expect(state.calls).toContainEqual(["eq","account_manager_sales_user_id","rep-id"]);
   expect(state.calls.some((c)=>c[1]==="account_manager")).toBe(false);
  });
 }
});
describe("customer search for logging (A1: everyone finds every customer)",()=>{
 beforeEach(()=>{state.calls=[];state.queries=[];state.rows=new Map();});
 it("searches the viewer's customers and everyone else's customers in the directory",async()=>{
  expect(await fetchSalesUserClients("rep-id",{search:"50123"})).toMatchObject({clients:[],ownCount:0,otherCount:0});
  const plain=state.queries.filter((q)=>!q.some((c)=>c[0]==="or"&&String(c[1]).includes("_search_key")));
  expect(plain).toHaveLength(2);
  for(const query of state.queries) expect(query[0]).toEqual(["from","sales_customer_directory"]);
  for(const query of plain) expect(query.find((c)=>c[0]==="or"&&String(c[1]).includes("customer_code.eq.50123"))).toBeTruthy();
  expect(state.calls).toContainEqual(["eq","account_manager_sales_user_id","rep-id"]);
  expect(state.calls).toContainEqual(["or","account_manager_sales_user_id.is.null,account_manager_sales_user_id.neq.rep-id"]);
 });
 it("never selects phone, email, tax id or bookkeeping number",async()=>{
  await fetchSalesUserClients("rep-id",{search:"אריאל"});
  expect(state.queries.length).toBeGreaterThanOrEqual(2);
  for(const query of state.queries){
   const select=String(query.find((c)=>c[0]==="select")?.[1]);
   expect(select).not.toMatch(/\*|phone|mobile|email|tax_id|bookkeeping_no/);
   expect(select).toContain("account_manager");
   // Contact person only for the viewer's own customers.
   const ownQuery=query.some((c)=>c[0]==="eq"&&c[1]==="account_manager_sales_user_id");
   expect(select.includes("contact_person")).toBe(ownQuery);
  }
 });
 it("puts the viewer's own customers first and names every owner",async()=>{
  state.rows.set("own",[{client_ref:"bina:2",customer_code:2,customer_name:"אריאל שלי",account_manager:"רגב הילת",account_manager_sales_user_id:"rep-id",contact_person:"דנה"}]);
  state.rows.set("other",[{client_ref:"bina:1",customer_code:1,customer_name:"אריאל שלמוביץ'",account_manager:"מתי ברגר",account_manager_sales_user_id:"rep-b"}]);
  const result=await fetchSalesUserClients("rep-id",{search:"אריאל"});
  expect(result.clients.map((c)=>[c.client_ref,c.is_own,c.account_manager])).toEqual([["bina:2",true,"רגב הילת"],["bina:1",false,"מתי ברגר"]]);
  expect(result.clients[0].contact_person).toBe("דנה");
  expect(result.clients[1].contact_person).toBeNull();
  // The pre-rebuild portal reads ownClients/owner_name.
  expect(result.ownClients).toEqual(result.clients);
  expect(result.clients[1].owner_name).toBe("מתי ברגר");
 });
 it("respects the limit across both groups",async()=>{
  state.rows.set("own",[{client_ref:"bina:2",customer_name:"a",account_manager_sales_user_id:"rep-id"}]);
  state.rows.set("other",[{client_ref:"bina:3",customer_name:"b"},{client_ref:"bina:4",customer_name:"c"}]);
  expect((await fetchSalesUserClients("rep-id",{search:"x",limit:2})).clients.map((c)=>c.client_ref)).toEqual(["bina:2","bina:3"]);
 });
});
