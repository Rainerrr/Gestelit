import { createServiceSupabase } from "@/lib/supabase/client";
import { heSearchKey } from "@/lib/search/hebrew";

export const BINA_CLIENT_AREA_OPTIONS = [
  { code: "02", label: "ירושלים" },
  { code: "03", label: "תל אביב יפו והמרכז" },
  { code: "04", label: "חיפה והצפון" },
  { code: "08", label: "השפלה והדרום" },
] as const;

export const BINA_CLIENT_STATUS_OPTIONS = ["פעיל", "פעיל מועדף", "לא פעיל"] as const;

export type PendingBinaClientInput = {
  customer_name: string;
  legal_name?: string | null;
  customer_group: string;
  area_code?: string | null;
  area?: string | null;
  status?: string | null;
  customer_warehouse?: string | null;
  address_line?: string | null;
  neighborhood?: string | null;
  city?: string | null;
  po_box?: string | null;
  postal_code?: string | null;
  bookkeeping_no?: string | null;
  tax_id?: string | null;
  contact_person?: string | null;
  phone?: string | null;
  mobile?: string | null;
  email?: string | null;
  salesperson?: string | null;
  notes?: string | null;
  allow_similar_name?: boolean;
};

export type PendingBinaClient = {
  id: string;
  bina_customer_code: number | null;
  customer_name: string;
  legal_name: string | null;
  customer_group: string;
  area_code: string | null;
  area: string | null;
  status: string;
  customer_warehouse: string | null;
  address_line: string | null;
  neighborhood: string | null;
  city: string | null;
  po_box: string | null;
  postal_code: string | null;
  bookkeeping_no: string | null;
  tax_id: string | null;
  contact_person: string | null;
  phone: string | null;
  mobile: string | null;
  email: string | null;
  salesperson: string | null;
  notes: string | null;
  sync_status: "pending" | "ready" | "synced" | "failed" | "rejected";
  created_by_sales_user: string;
  created_at: string;
  updated_at: string;
};

/** An existing customer returned with a duplicate answer, so the UI can say "הלקוח קיים, משויך ל-X" and offer "בחר אותו". */
export type BinaClientMatch = {
  client_ref: string;
  customer_code: number | null;
  local_client_id: string | null;
  customer_name: string;
  customer_group: string | null;
  account_manager: string | null;
  account_manager_sales_user_id: string | null;
  /** The signed-in rep is the account manager. */
  is_own: boolean;
  source: string | null;
  sync_status: string | null;
};

export class BinaClientValidationError extends Error {
  /** CLIENT_ALREADY_EXISTS: the customer the new one duplicates. CLIENT_SIMILAR_EXISTS: the closest match. */
  existingClient?: BinaClientMatch;
  /** CLIENT_SIMILAR_EXISTS: every likely match (up to 5). */
  similarClients?: BinaClientMatch[];

  constructor(public readonly code: string, details: { existingClient?: BinaClientMatch; similarClients?: BinaClientMatch[] } = {}) {
    super(code);
    this.name = "BinaClientValidationError";
    if (details.existingClient) this.existingClient = details.existingClient;
    if (details.similarClients) this.similarClients = details.similarClients;
  }
}

export function normalizeBinaClientText(value: unknown, maxLength = 250) {
  if (typeof value !== "string") return null;
  const normalized = value.replace(/\s+/g, " ").trim().slice(0, maxLength);
  return normalized || null;
}

export function normalizeBinaClientInput(input: PendingBinaClientInput): PendingBinaClientInput {
  const areaCode = normalizeBinaClientText(input.area_code, 2);
  const knownArea = BINA_CLIENT_AREA_OPTIONS.find((option) => option.code === areaCode);

  return {
    customer_name: normalizeBinaClientText(input.customer_name, 200) ?? "",
    legal_name: normalizeBinaClientText(input.legal_name, 200),
    customer_group: normalizeBinaClientText(input.customer_group, 120) ?? "",
    area_code: areaCode,
    area: knownArea?.label ?? normalizeBinaClientText(input.area, 120),
    status: normalizeBinaClientText(input.status, 50) ?? "פעיל",
    customer_warehouse: normalizeBinaClientText(input.customer_warehouse, 120),
    address_line: normalizeBinaClientText(input.address_line, 250),
    neighborhood: normalizeBinaClientText(input.neighborhood, 120),
    city: normalizeBinaClientText(input.city, 120),
    po_box: normalizeBinaClientText(input.po_box, 30),
    postal_code: normalizeBinaClientText(input.postal_code, 20),
    bookkeeping_no: normalizeBinaClientText(input.bookkeeping_no, 50),
    tax_id: normalizeBinaClientText(input.tax_id, 30),
    contact_person: normalizeBinaClientText(input.contact_person, 120),
    phone: normalizeBinaClientText(input.phone, 30),
    mobile: normalizeBinaClientText(input.mobile, 30),
    email: normalizeBinaClientText(input.email, 200)?.toLowerCase() ?? null,
    salesperson: normalizeBinaClientText(input.salesperson, 120),
    notes: normalizeBinaClientText(input.notes, 2000),
  };
}

export function validateBinaClientInput(input: PendingBinaClientInput) {
  const normalized = normalizeBinaClientInput(input);
  const errors: string[] = [];
  if (normalized.customer_name.length < 2) errors.push("CLIENT_NAME_REQUIRED");
  if (!normalized.customer_group) errors.push("CLIENT_GROUP_REQUIRED");
  if (normalized.area_code && !BINA_CLIENT_AREA_OPTIONS.some((option) => option.code === normalized.area_code)) {
    errors.push("INVALID_CLIENT_AREA");
  }
  if (normalized.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized.email)) errors.push("INVALID_CLIENT_EMAIL");
  if (normalized.tax_id && !/^[0-9-]{5,15}$/.test(normalized.tax_id)) errors.push("INVALID_CLIENT_TAX_ID");
  return errors;
}

function comparableClientName(value: string) {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase("he")
    .replace(/בע["״']?מ/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

function editDistance(left: string, right: string) {
  const previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let leftIndex = 1; leftIndex <= left.length; leftIndex += 1) {
    const current = [leftIndex];
    for (let rightIndex = 1; rightIndex <= right.length; rightIndex += 1) {
      current[rightIndex] = Math.min(
        current[rightIndex - 1] + 1,
        previous[rightIndex] + 1,
        previous[rightIndex - 1] + (left[leftIndex - 1] === right[rightIndex - 1] ? 0 : 1),
      );
    }
    previous.splice(0, previous.length, ...current);
  }
  return previous[right.length];
}

export function isLikelySameClientName(left: string, right: string) {
  const normalizedLeft = comparableClientName(left);
  const normalizedRight = comparableClientName(right);
  if (Math.min(normalizedLeft.length, normalizedRight.length) < 4) return false;
  if (normalizedLeft.includes(normalizedRight) || normalizedRight.includes(normalizedLeft)) return true;
  // Full vs defective Hebrew spelling ("תיאטרון הבימה" / "תאטרון הבמה") is the same client name.
  const keyLeft = heSearchKey(normalizedLeft);
  const keyRight = heSearchKey(normalizedRight);
  if (Math.min(keyLeft.length, keyRight.length) >= 3 && (keyLeft.includes(keyRight) || keyRight.includes(keyLeft))) return true;
  const distance = editDistance(normalizedLeft, normalizedRight);
  return distance <= Math.max(1, Math.floor(Math.max(normalizedLeft.length, normalizedRight.length) * 0.18));
}

function escapeLike(value: string) {
  return value.replaceAll("%", "\\%").replaceAll("_", "\\_");
}

/**
 * The Hebrew-tolerant key of a client name without the company suffix ("בע״מ"). Two names with the same key are
 * the same customer: allow_similar_name cannot create the second one.
 */
export function duplicateClientKey(value: string) {
  return heSearchKey(value.normalize("NFKC").replace(/בע["״'׳]?מ/g, ""));
}

const MATCH_COLUMNS = "client_ref,customer_code,local_client_id,customer_name,customer_group,account_manager,account_manager_sales_user_id,source,sync_status";

function toMatch(row: Record<string, unknown>, salesUserId: string): BinaClientMatch {
  return {
    client_ref: String(row.client_ref),
    customer_code: (row.customer_code as number | null) ?? null,
    local_client_id: (row.local_client_id as string | null) ?? null,
    customer_name: String(row.customer_name ?? ""),
    customer_group: (row.customer_group as string | null) ?? null,
    account_manager: (row.account_manager as string | null) ?? null,
    account_manager_sales_user_id: (row.account_manager_sales_user_id as string | null) ?? null,
    is_own: row.account_manager_sales_user_id === salesUserId,
    source: (row.source as string | null) ?? null,
    sync_status: (row.sync_status as string | null) ?? null,
  };
}

export async function createPendingBinaClient(
  salesUser: { id: string; full_name: string },
  input: PendingBinaClientInput,
) {
  const normalized = normalizeBinaClientInput({
    ...input,
    salesperson: salesUser.full_name,
  });
  const errors = validateBinaClientInput(normalized);
  if (errors.length > 0) throw new BinaClientValidationError(errors[0]);

  const supabase = createServiceSupabase();
  const nameKey = duplicateClientKey(normalized.customer_name);
  const [byName, byKey, similar] = await Promise.all([
    supabase.from("sales_customer_directory").select(MATCH_COLUMNS)
      .ilike("customer_name", escapeLike(normalized.customer_name)).limit(5),
    nameKey.length >= 2
      ? supabase.from("sales_customer_directory").select(MATCH_COLUMNS).eq("customer_name_search_key", nameKey).limit(5)
      : Promise.resolve({ data: [], error: null }),
    supabase.rpc("search_sales_client_activity", { p_search: normalized.customer_name, p_limit: 5 }),
  ]);
  for (const result of [byName, byKey, similar]) if (result.error) throw new Error(result.error.message);

  // Likely matches from the tolerant search, with their owner (the RPC rows carry no client_ref or owner).
  const likely = ((similar.data ?? []) as Array<{ customer_name?: string | null; customer_code?: number | null; local_client_id?: string | null }>)
    .filter((row) => isLikelySameClientName(normalized.customer_name, String(row.customer_name ?? "")));
  const refs = [...new Set(likely.map((row) => (
    row.customer_code != null ? `bina:${row.customer_code}` : row.local_client_id ? `local:${row.local_client_id}` : null
  )).filter((ref): ref is string => Boolean(ref)))];
  let similarRows: Array<Record<string, unknown>> = [];
  if (refs.length > 0) {
    const { data: owners, error: ownerError } = await supabase.from("sales_customer_directory").select(MATCH_COLUMNS).in("client_ref", refs);
    if (ownerError) throw new Error(ownerError.message);
    const byRef = new Map(((owners ?? []) as Array<Record<string, unknown>>).map((row) => [String(row.client_ref), row]));
    similarRows = refs.map((ref) => byRef.get(ref)).filter((row): row is Record<string, unknown> => Boolean(row));
  }

  // Same name (case-insensitive) or the same Hebrew-tolerant key: always a duplicate, allow_similar_name or not.
  const candidates = [
    ...((byName.data ?? []) as Array<Record<string, unknown>>),
    ...((byKey.data ?? []) as Array<Record<string, unknown>>),
    ...similarRows,
  ];
  const exactMatch = candidates.find((row) => (
    String(row.customer_name ?? "").localeCompare(normalized.customer_name, "he", { sensitivity: "base" }) === 0
    || (nameKey.length >= 2 && duplicateClientKey(String(row.customer_name ?? "")) === nameKey)
  ));
  if (exactMatch) {
    throw new BinaClientValidationError("CLIENT_ALREADY_EXISTS", { existingClient: toMatch(exactMatch, salesUser.id) });
  }

  if (input.allow_similar_name !== true && likely.length > 0) {
    const similarClients = similarRows.map((row) => toMatch(row, salesUser.id));
    throw new BinaClientValidationError("CLIENT_SIMILAR_EXISTS", { existingClient: similarClients[0], similarClients });
  }

  const { data, error } = await supabase
    .from("pending_bina_clients")
    .insert({
      ...normalized,
      created_by_sales_user: salesUser.id,
      sync_status: "pending",
    })
    .select("*")
    .single();
  if (error?.code === "23505") throw new BinaClientValidationError("CLIENT_ALREADY_EXISTS");
  if (error) throw new Error(error.message);
  return data as PendingBinaClient;
}
