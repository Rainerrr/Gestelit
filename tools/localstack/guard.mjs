// Shared production guard for every local-stack script (seed, env generator).
// The hosted production project must never be reached from test tooling.
export const PRODUCTION_REF = "nuhbytocovtywdrgwgzk";

export function assertTestSupabaseUrl(url, { allowRemote = false } = {}) {
  if (!url) throw new Error("NEXT_PUBLIC_SUPABASE_URL is missing (expected it in .env.test)");
  if (String(url).includes(PRODUCTION_REF)) {
    throw new Error(`Refusing to run: the Supabase URL points at the production project (${PRODUCTION_REF}).`);
  }
  const host = new URL(url).hostname;
  const local = host === "127.0.0.1" || host === "localhost" || host === "::1";
  if (!local && !allowRemote) {
    throw new Error(
      `Refusing to run against non-local host ${host}. Pass --allow-remote only for a dedicated test branch (never production).`,
    );
  }
  return url;
}
