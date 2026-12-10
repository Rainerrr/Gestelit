import { describe, expect, it } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { assertTestSupabaseUrl, PRODUCTION_REF } from "../../tools/localstack/guard.mjs";
import { technicalNamesIn } from "../visual/patterns";

describe("local stack production guard", () => {
  it("refuses the production project, with or without --allow-remote", () => {
    const url = `https://${PRODUCTION_REF}.supabase.co`;
    expect(() => assertTestSupabaseUrl(url)).toThrow(/production/);
    expect(() => assertTestSupabaseUrl(url, { allowRemote: true })).toThrow(/production/);
  });
  it("refuses other remote hosts unless explicitly allowed", () => {
    expect(() => assertTestSupabaseUrl("https://abcdefgh.supabase.co")).toThrow(/non-local/);
    expect(assertTestSupabaseUrl("https://abcdefgh.supabase.co", { allowRemote: true })).toBe("https://abcdefgh.supabase.co");
  });
  it("accepts the local gateway and refuses a missing URL", () => {
    expect(assertTestSupabaseUrl("http://127.0.0.1:55434")).toBe("http://127.0.0.1:55434");
    expect(() => assertTestSupabaseUrl("")).toThrow(/missing/);
  });
});

describe("gen-env.mjs", () => {
  const run = (dir: string, db: string) =>
    execFileSync(process.execPath, [path.resolve(__dirname, "../../tools/localstack/gen-env.mjs"), dir, db], { encoding: "utf8" });
  const parse = (file: string) =>
    Object.fromEntries(
      fs.readFileSync(file, "utf8").split("\n").filter((l) => /^[A-Z0-9_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
    );

  it("writes local-only keys signed with the generated secret and keeps them on rerun", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "visual-env-"));
    try {
      run(dir, "visual_a");
      const first = parse(path.join(dir, ".env.test"));
      expect(first.NEXT_PUBLIC_SUPABASE_URL).toBe("http://127.0.0.1:55434");
      expect(first.OPENAI_API_KEY).toBe("");
      expect(JSON.stringify(first)).not.toContain(PRODUCTION_REF);
      for (const [key, role] of [["SUPABASE_SERVICE_ROLE_KEY", "service_role"], ["NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon"]]) {
        const [head, body, sig] = first[key].split(".");
        const expected = crypto.createHmac("sha256", first.LOCALSTACK_JWT_SECRET).update(`${head}.${body}`).digest("base64url");
        expect(sig).toBe(expected);
        expect(JSON.parse(Buffer.from(body, "base64url").toString()).role).toBe(role);
      }
      run(dir, "visual_b");
      const second = parse(path.join(dir, ".env.test"));
      expect(second.LOCALSTACK_DB).toBe("visual_b");
      expect(second.LOCALSTACK_JWT_SECRET).toBe(first.LOCALSTACK_JWT_SECRET);
      expect(second.SUPABASE_SERVICE_ROLE_KEY).toBe(first.SUPABASE_SERVICE_ROLE_KEY);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("technical-name check", () => {
  it("flags view, table and RPC names, undefined and NaN", () => {
    expect(technicalNamesIn("מקור: mart_sales_bina_orders ו-bina_dfhazmrashi")).toEqual(["mart_sales_bina_orders", "bina_dfhazmrashi"]);
    expect(technicalNamesIn("stg_bina_work_orders, rpc_x, get_jobs_with_stats")).toEqual(["stg_bina_work_orders", "rpc_x", "get_jobs_with_stats"]);
    expect(technicalNamesIn("סה״כ undefined ₪ / NaN%")).toEqual(["undefined", "NaN"]);
  });
  it("does not flag ordinary Hebrew copy or the BINA product name", () => {
    expect(technicalNamesIn("נתוני BINA · סנכרון פק״עות: 9 בדצמבר 2026 · 16 . נשלח")).toEqual([]);
    expect(technicalNamesIn("forget_me, budget_total")).toEqual([]);
  });
});
