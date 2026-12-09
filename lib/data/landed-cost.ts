import { createServiceSupabase } from "@/lib/supabase/client";
import { isLatinOnlyQuery, qwertyToHebrew } from "@/lib/search/hebrew";
import type { CostLine, ImportFileInput, LandedDefaults, validateLandedDefault } from "@/lib/landed-cost/calculator";
export * from "@/lib/landed-cost/calculator";

export async function fetchLandedCosts(input: { fileId?: string | null; search?: string } = {}) {
  const fileId = input.fileId && /^[0-9a-f-]{36}$/i.test(input.fileId) ? input.fileId : null;
  if (input.fileId && !fileId) throw Error("INVALID_IMPORT_FILE");
  const search = (input.search ?? "").trim().slice(0, 100);
  const run = async (searchText: string) => {
    const { data, error } = await createServiceSupabase()
      .rpc("get_landed_costs", { file_id: fileId, search_text: searchText })
      .abortSignal(AbortSignal.timeout(20000));
    if (error || !data) throw Error("LANDED_COST_UNAVAILABLE");
    return data as { files?: unknown[] };
  };
  // The SQL search is Hebrew-tolerant; a Latin-only search with no file is retried as wrong-keyboard Hebrew.
  let data = await run(search);
  if (search && isLatinOnlyQuery(search) && !(data.files?.length)) {
    const retry = await run(qwertyToHebrew(search));
    if (retry.files?.length) data = retry;
  }
  return data as {
    files: Array<Record<string, unknown>>;
    lines: Array<Record<string, unknown>>;
    defaults: LandedDefaults[];
    formula: string;
    truncated: boolean;
  };
}

export async function saveImportFile(
  actor: { id: string; role: string },
  file: ImportFileInput,
  lines: CostLine[],
  expectedUpdatedAt: string | null,
) {
  const { data, error } = await createServiceSupabase().rpc("save_import_file", {
    actor: actor.id,
    actor_role: actor.role,
    file,
    lines,
    expected_updated_at: expectedUpdatedAt,
  });
  if (error) {
    if (error.message?.includes("STALE_RECORD")) throw Error("STALE_RECORD");
    if (error.message?.includes("IMPORT_FILE_NOT_FOUND")) throw Error("IMPORT_FILE_NOT_FOUND");
    if (error.code === "23505") throw Error("INVALID_DUPLICATE_REFERENCE");
    throw Error("IMPORT_SAVE_FAILED");
  }
  return String(data);
}

export async function addLandedCostDefault(
  actor: { id: string; role: string },
  value: ReturnType<typeof validateLandedDefault>,
) {
  const { data, error } = await createServiceSupabase().rpc("add_landed_cost_default", {
    actor: actor.id,
    actor_role: actor.role,
    new_valid_from: value.valid_from,
    new_port_release_pct: value.port_release_pct,
    new_freight_amount_ils: value.freight_amount_ils,
    new_freight_basis_tons: value.freight_basis_tons,
    new_note: value.note,
  });
  if (error) throw Error(error.code === "23505" ? "INVALID_DUPLICATE_DEFAULT_DATE" : "IMPORT_SAVE_FAILED");
  return data as { id: string; filesDatedAfter: number };
}
