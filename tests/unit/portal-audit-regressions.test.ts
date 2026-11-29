import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ sales: vi.fn(), admin: vi.fn(), db: vi.fn(), auth: vi.fn(), limit: vi.fn(), summarize: vi.fn() }));
vi.mock("@/lib/auth/sales-session", () => ({getSalesSessionUser:mocks.sales}));
vi.mock("@/lib/auth/admin-session", () => ({hasAdminSession:mocks.admin}));
vi.mock("@/lib/supabase/client", () => ({createServiceSupabase:mocks.db}));
vi.mock("@/app/api/admin/sales-daily-log/_route-utils", () => ({requireSalesAdmin:mocks.auth, salesRouteError:() => new Response(null,{status:500})}));
vi.mock("@/lib/ai/rate-limit", () => ({checkInMemoryRateLimit:mocks.limit}));
vi.mock("@/lib/data/sales-ai", () => ({summarizeSalesActivityNote:mocks.summarize}));
import { GET } from "@/app/api/sales/attachments/[id]/route";
import { POST } from "@/app/api/admin/sales-daily-log/summarize/route";
beforeEach(() => {vi.clearAllMocks(); mocks.admin.mockResolvedValue(false);});
it("denies purchasing attachments before any attachment lookup", async () => {
 mocks.sales.mockRejectedValue(new Error("SALES_FORBIDDEN"));
 const r=await GET(new Request("https://example.test/api/sales/attachments/x"),{params:Promise.resolve({id:"x"})});
 expect(r.status).toBe(403);expect(mocks.db).not.toHaveBeenCalled();
});
it("fails closed on attachment authorization outage without exposing internals",async () => {
 mocks.sales.mockRejectedValue(new Error("private connection details"));
 const r=await GET(new Request("https://example.test/api/sales/attachments/x"),{params:Promise.resolve({id:"x"})});
 expect(r.status).toBe(503);expect(await r.json()).toEqual({error:"SALES_AUTHORIZATION_UNAVAILABLE"});expect(mocks.db).not.toHaveBeenCalled();
});
it("rate limits summaries by named account regardless of client password header", async () => {
 mocks.auth.mockResolvedValue({user:{id:"named-admin"}});mocks.limit.mockReturnValue({allowed:true});mocks.summarize.mockResolvedValue({summary:"ok"});
 for(const password of ["first","changed"]){
 const r=await POST(new Request("https://example.test/api/admin/sales-daily-log/summarize",{method:"POST",headers:{"X-Admin-Password":password},body:JSON.stringify({rawNote:"note"})}));expect(r.status).toBe(200);
 }
 expect(mocks.limit.mock.calls.map(c=>c[0])).toEqual(["sales-summary:named-admin","sales-summary:named-admin"]);
});
