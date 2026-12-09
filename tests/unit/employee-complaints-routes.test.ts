import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  inserts: [] as Record<string, unknown>[],
  notifications: [] as Record<string, unknown>[],
  workerLookups: 0,
  rpc: [] as { name: string; args: Record<string, unknown> }[],
  allowed: true,
  insertError: null as null | { code: string; message: string },
  portalUser: null as null | Record<string, unknown>,
  cookie: vi.fn(),
}));

vi.mock("next/headers", () => ({ cookies: async () => ({ get: db.cookie }) }));
vi.mock("@/lib/supabase/client", () => ({
  createServiceSupabase: () => ({
    from: (table: string) => {
      if (table === "employee_complaints")
        return {
          insert: (row: Record<string, unknown>) => {
            db.inserts.push(row);
            return {
              select: () => ({
                single: async () =>
                  db.insertError
                    ? { data: null, error: db.insertError }
                    : { data: { id: "c1", public_ref: row.public_ref }, error: null },
              }),
            };
          },
        };
      if (table === "workers") {
        db.workerLookups++;
        return { select: () => ({ eq: () => ({ limit: () => ({ maybeSingle: async () => ({ data: { id: "w1" }, error: null }) }) }) }) };
      }
      if (table === "notifications")
        return {
          insert: (row: Record<string, unknown>) => {
            db.notifications.push(row);
            return { select: () => ({ single: async () => ({ data: row, error: null }) }) };
          },
        };
      if (table === "sales_users")
        return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: db.portalUser, error: null }) }) }) };
      throw new Error(`unexpected table ${table}`);
    },
    rpc: async (name: string, args: Record<string, unknown>) => {
      db.rpc.push({ name, args });
      return { data: [{ allowed: db.allowed, retry_after_seconds: 900 }], error: null };
    },
    storage: { from: () => ({ upload: async () => ({ error: null }), remove: async () => ({}) }) },
  }),
}));

import { POST } from "@/app/api/complaints/route";
import { GET as listGet } from "@/app/api/admin/hr/complaints/route";
import { GET as exportGet } from "@/app/api/admin/hr/complaints/export/route";
import { canOpenPage, canUseAdminApi } from "@/lib/auth/portal-policy";
import { canAccessHr } from "@/lib/auth/hr-access";
import { createSalesSessionToken } from "@/lib/auth/session-token";

const post = (body: unknown, headers: Record<string, string> = {}) =>
  POST(
    new Request("http://localhost:3000/api/complaints", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        host: "localhost:3000",
        "x-forwarded-for": "10.0.0.7",
        "content-length": String(Buffer.byteLength(JSON.stringify(body))),
        ...headers,
      },
      body: JSON.stringify(body),
    }),
  );

beforeEach(() => {
  db.inserts = [];
  db.notifications = [];
  db.workerLookups = 0;
  db.rpc = [];
  db.allowed = true;
  db.insertError = null;
  db.portalUser = null;
  db.cookie.mockReset();
  process.env.ADMIN_SESSION_SECRET = "test-secret";
});

describe("POST /api/complaints", () => {
  it("stores an anonymous complaint without the name, phone or worker code it was sent", async () => {
    const res = await post({
      category: "conduct",
      description: "יחס פוגעני מצד ממונה",
      mode: "anonymous",
      name: "דני",
      phone: "0501234567",
      workerCode: "1234",
    });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.publicRef).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    expect(db.workerLookups).toBe(0);
    expect(db.inserts).toHaveLength(1);
    expect(db.inserts[0]).toMatchObject({
      is_anonymous: true,
      worker_id: null,
      contact_name: null,
      contact_phone: null,
      worker_code_entered: null,
    });
    expect(JSON.stringify(db.inserts[0])).not.toMatch(/10\.0\.0\.7|דני|0501234567/);
  });

  it("matches the worker code to a worker on a named complaint", async () => {
    const res = await post({
      category: "pay", description: "לא קיבלתי שעות נוספות", mode: "named",
      name: "דני", phone: "050-1234567", workerCode: "1234",
    });
    expect(res.status).toBe(201);
    expect(db.workerLookups).toBe(1);
    expect(db.inserts[0]).toMatchObject({
      is_anonymous: false, worker_id: "w1", contact_name: "דני", contact_phone: "0501234567", worker_code_entered: "1234",
    });
  });

  it("notifies admins with the reference and topic only", async () => {
    await post({ category: "safety", description: "מגן חסר במכונה", mode: "anonymous" });
    expect(db.notifications).toHaveLength(1);
    expect(db.notifications[0].notification_type).toBe("employee_complaint_new");
    expect(String(db.notifications[0].message)).not.toContain("מגן חסר");
  });

  it("rate-limits with a hashed key and never sends the raw IP", async () => {
    db.allowed = false;
    const res = await post({ category: "safety", description: "מגן חסר במכונה", mode: "anonymous" });
    expect(res.status).toBe(429);
    expect(db.inserts).toHaveLength(0);
    expect(db.rpc[0].name).toBe("consume_sales_login_rate_limit");
    expect(String(db.rpc[0].args.p_key_hash)).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(db.rpc[0].args)).not.toContain("10.0.0.7");
  });

  it("keys the IP bucket on the proxy-appended address, then checks a global hourly bucket", async () => {
    await post({ category: "safety", description: "מגן חסר במכונה", mode: "anonymous" }, { "x-forwarded-for": "1.1.1.1, 10.0.0.7" });
    await post({ category: "safety", description: "מגן חסר במכונה", mode: "anonymous" }, { "x-forwarded-for": "2.2.2.2, 10.0.0.7" });
    // two submissions x (IP bucket + global bucket); no photo, so no photo bucket
    expect(db.rpc).toHaveLength(4);
    expect(db.rpc[0].args.p_key_hash).toBe(db.rpc[2].args.p_key_hash);
    expect(db.rpc[1].args.p_key_hash).toBe(db.rpc[3].args.p_key_hash);
    expect(db.rpc[0].args.p_key_hash).not.toBe(db.rpc[1].args.p_key_hash);
    expect(db.rpc[1].args).toMatchObject({ p_limit: 61, p_window_seconds: 3600 });
  });

  it("refuses a body without Content-Length before reading it", async () => {
    const res = await POST(
      new Request("http://localhost:3000/api/complaints", {
        method: "POST",
        headers: { "content-type": "application/json", host: "localhost:3000" },
        body: JSON.stringify({ category: "safety", description: "מגן חסר במכונה", mode: "anonymous" }),
      }),
    );
    expect(res.status).toBe(411);
    expect(db.inserts).toHaveLength(0);
  });

  it("returns field errors for invalid input without saving", async () => {
    const res = await post({ category: "safety", description: "", mode: "named" });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(Object.keys(body.fields).sort()).toEqual(["description", "name", "phone"]);
    expect(db.inserts).toHaveLength(0);
  });

  it("rejects cross-site posts", async () => {
    const res = await post({ category: "safety", description: "מגן חסר במכונה", mode: "anonymous" }, { origin: "https://evil.example" });
    expect(res.status).toBe(403);
  });

  it("never logs the complaint body when saving fails", async () => {
    db.insertError = { code: "23514", message: "violates check constraint, row contains יחס פוגעני מאוד" };
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await post({ category: "conduct", description: "יחס פוגעני מאוד", mode: "anonymous" });
    expect(res.status).toBe(500);
    const logged = JSON.stringify(spy.mock.calls);
    expect(logged).not.toContain("יחס פוגעני");
    spy.mockRestore();
  });
});

describe("HR access", () => {
  const req = (path: string) => new Request(`http://localhost:3000${path}`);
  it("only HR-capable roles (admin today) may open HR pages and APIs", () => {
    expect(canOpenPage("admin", "/admin/hr/complaints")).toBe(true);
    expect(canOpenPage("sales", "/admin/hr/complaints")).toBe(false);
    expect(canOpenPage("purchasing", "/admin/hr/complaints/poster")).toBe(false);
    expect(canUseAdminApi("admin", req("/api/admin/hr/complaints"))).toBe(true);
    expect(canUseAdminApi("sales", req("/api/admin/hr/complaints"))).toBe(false);
    expect(canUseAdminApi("purchasing", req("/api/admin/hr/complaints/export"))).toBe(false);
    expect(canAccessHr({ portal_role: "admin", is_active: false })).toBe(false);
    expect(canAccessHr(null)).toBe(false);
  });

  it.each([
    ["list", () => listGet(req("/api/admin/hr/complaints"))],
    ["export", () => exportGet(req("/api/admin/hr/complaints/export"))],
  ])("a sales rep gets 403 on the %s route", async (_name, call) => {
    const rep = {
      id: "rep-a", email: "a@example.test", full_name: "A", phone: null,
      is_active: true, portal_role: "sales", session_version: 1,
    };
    db.portalUser = rep;
    db.cookie.mockReturnValue({ value: createSalesSessionToken(rep) });
    const res = await call();
    expect(res.status).toBe(403);
  });

  it("an anonymous visitor gets 401 on the list route", async () => {
    db.cookie.mockReturnValue(undefined);
    const res = await listGet(req("/api/admin/hr/complaints"));
    expect(res.status).toBe(401);
  });
});
