import { NextResponse } from "next/server";
import { createServiceSupabase } from "@/lib/supabase/client";
import {
  deployedCommit,
  pingSupabase,
  type HealthBody,
} from "@/lib/status/health";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/** Public, no auth: which commit is live and whether the database answers. */
export async function GET() {
  const body: HealthBody = {
    commit: deployedCommit(process.env),
    supabase: await pingSupabase(createServiceSupabase),
  };
  return NextResponse.json(body, {
    headers: { "Cache-Control": "no-store" },
  });
}
