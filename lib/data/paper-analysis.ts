import {reconcilePaper} from "./purchase-ledger";
import { createServiceSupabase } from "@/lib/supabase/client";
import { compactDate } from "@/lib/calendar";
import { cachedBina } from "@/lib/server/bina-cache";
import { defaultPaperRange, type PaperAnalysis } from "@/lib/paper/summary";
export * from "@/lib/paper/summary";

// Paper screen v1 (plan 1.7): supplier-invoice lines classified as paper.
export async function fetchPaperAnalysis(input: { from?: string; to?: string; paperType?: string } = {}) {
  const fallback = defaultPaperRange();
  const from = input.from || fallback.from;
  const to = input.to || fallback.to;
  if (!compactDate(from) || !compactDate(to) || from > to || Date.parse(to) - Date.parse(from) > 3660 * 86400000)
    throw Error("INVALID_DATE_RANGE");
  const paperType = (input.paperType ?? "").trim().slice(0, 80);
  // Server cache under "bina:" (lib/server/bina-cache.ts): cleared by every BINA sync (and the procurement refresh)
  // and by supplier-role / import / capability writes; 10 min is only the safety net.
  return cachedBina("paper", { from, to, paperType }, async () => {
    // One shared retry for a short transient SQL or gateway failure on a cold five-year read.
    const start = Date.now();
    const read = () => createServiceSupabase()
      .rpc("get_paper_analysis_v1", { date_from: from, date_to: to, paper_type_filter: paperType })
      .abortSignal(AbortSignal.timeout(20000));
    let response = await read();
    if (response.error && Date.now() - start < 8500 &&
      (response.error.code === "57014" || [0, 502, 503, 504].includes(response.status))) {
      await new Promise(resolve => setTimeout(resolve, 400));
      response = await read();
    }
    if (response.error || !response.data) throw Error("PAPER_UNAVAILABLE");
    return reconcilePaper(response.data as PaperAnalysis);
  });
}

