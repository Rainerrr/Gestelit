import { describe, expect, it } from "vitest";
import {
  assertNotProductionSupabase,
  PRODUCTION_SUPABASE_REF,
} from "../test-env";

describe("integration test production guard", () => {
  it("refuses the production Supabase URL in any case", () => {
    expect(() =>
      assertNotProductionSupabase(`https://${PRODUCTION_SUPABASE_REF}.supabase.co`),
    ).toThrow(/production/);
    expect(() =>
      assertNotProductionSupabase(`https://${PRODUCTION_SUPABASE_REF.toUpperCase()}.supabase.co`),
    ).toThrow();
  });
  it("allows a test or local URL and an unset URL", () => {
    expect(() => assertNotProductionSupabase("http://127.0.0.1:54321")).not.toThrow();
    expect(() => assertNotProductionSupabase("https://abcdtest.supabase.co")).not.toThrow();
    expect(() => assertNotProductionSupabase(undefined)).not.toThrow();
  });
});
