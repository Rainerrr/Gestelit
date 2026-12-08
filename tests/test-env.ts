import { config } from "dotenv";
import path from "path";

/** Production Supabase project ref. Integration tests must never touch it. */
export const PRODUCTION_SUPABASE_REF = "nuhbytocovtywdrgwgzk";

/**
 * Throws when the given Supabase URL points at production. The integration
 * suite and its global teardown delete rows with the service role, so this
 * guard runs before any client is created.
 */
export function assertNotProductionSupabase(url: string | undefined | null) {
  if (url && url.toLowerCase().includes(PRODUCTION_SUPABASE_REF))
    throw new Error(
      `Refusing to run: the Supabase URL points at the production project (${PRODUCTION_SUPABASE_REF}). Point .env.test at a test database.`,
    );
}

/**
 * Loads `.env.test` (never `.env.local`, which may hold production keys) and
 * refuses to continue if it, or the ambient environment, targets production.
 */
export function loadTestEnv() {
  config({ path: path.resolve(process.cwd(), ".env.test"), override: true });
  assertNotProductionSupabase(process.env.NEXT_PUBLIC_SUPABASE_URL);
  assertNotProductionSupabase(process.env.SUPABASE_URL);
}
