"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { ChevronDown, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { heSearchKey } from "@/lib/search/hebrew";
import { salesFetch, SalesApiError } from "@/lib/sales/fetcher";
import { ownerOf } from "@/lib/sales/labels";
import { useSalesSession } from "@/lib/sales/use-sales-session";
import type { Hit } from "@/lib/sales/data/search";
import type { BinaClientMatch, PendingBinaClient, PendingBinaClientInput } from "@/lib/data/bina-client-onboarding";
import { CodeChip } from "@/components/sales/ui/cells";
import { useCustomerSearch } from "@/components/sales/ui/use-customer-search";
import { useToast } from "@/components/sales/ui/toast";
import { tokens } from "@/components/sales/ui/tokens";

/**
 * לקוח חדש, slim form (spec §4.11): שם הלקוח*, קבוצת לקוח*, טלפון, איש קשר; "כל הפרטים לבינה ▸" reveals the rest.
 * Live duplicate check while typing the name (300ms, ≥2 letters). On submit: 409 (same normalised name) offers only
 * "בחר אותו"; 400 similar offers "בחר אותו" on each match or "צור בכל זאת" (resends with allow_similar_name).
 */

/* ---------- Package-local adapters (contract §3.4, §3.5) ---------- */

const AREA_OPTIONS = [
  { code: "02", label: "ירושלים" },
  { code: "03", label: "תל אביב יפו והמרכז" },
  { code: "04", label: "חיפה והצפון" },
  { code: "08", label: "השפלה והדרום" },
] as const;
const STATUS_OPTIONS = ["פעיל", "פעיל מועדף", "לא פעיל"] as const;

async function listClientGroups(signal?: AbortSignal) {
  const json = await salesFetch<{ groups?: unknown }>("/api/sales/client-options", { signal });
  return Array.isArray(json.groups) ? json.groups.filter((group): group is string => typeof group === "string" && group.trim() !== "") : [];
}

async function createClient(input: PendingBinaClientInput) {
  const json = await salesFetch<{ client: PendingBinaClient }>("/api/sales/client-index", { method: "POST", json: input });
  return json.client;
}

/** Same rule as the server's duplicateClientKey: Hebrew-tolerant key without "בע״מ". */
export const duplicateKey = (value: string) => heSearchKey(value.normalize("NFKC").replace(/בע["״'׳]?מ/g, ""));

const matchToHit = (match: BinaClientMatch): Hit => ({
  client_ref: match.client_ref,
  name: match.customer_name,
  code: match.customer_code,
  local_client_id: match.local_client_id,
  group: match.customer_group,
  owner_id: match.account_manager_sales_user_id,
  owner_name: match.account_manager,
  is_mine: match.is_own,
});

const ERRORS: Record<string, string> = {
  CLIENT_NAME_REQUIRED: "צריך לכתוב שם לקוח של לפחות שני תווים.",
  CLIENT_GROUP_REQUIRED: "צריך לבחור קבוצת לקוח.",
  INVALID_CLIENT_EMAIL: "כתובת האימייל לא תקינה.",
  INVALID_CLIENT_TAX_ID: "מספר העוסק צריך לכלול 5 עד 15 ספרות, ואפשר גם מקפים.",
  INVALID_CLIENT_AREA: "האזור שבחרתם לא קיים ברשימה של BINA.",
  SALES_FORBIDDEN: "אין הרשאה לפעולה הזו.",
};

type Fields = Required<Pick<PendingBinaClientInput, "customer_name" | "customer_group">> & {
  [K in Exclude<keyof PendingBinaClientInput, "customer_name" | "customer_group" | "allow_similar_name" | "salesperson" | "area">]: string;
};

const emptyFields = (name: string): Fields => ({
  customer_name: name, customer_group: "", phone: "", contact_person: "", legal_name: "", area_code: "", status: "פעיל",
  customer_warehouse: "", mobile: "", email: "", address_line: "", city: "", neighborhood: "", po_box: "", postal_code: "",
  bookkeeping_no: "", tax_id: "", notes: "",
});

type ServerConflict = { kind: "exists"; matches: Hit[] } | { kind: "similar"; matches: Hit[] };

const fieldLabel = "text-[14px] font-medium";
const inputClass = cn("h-12 w-full rounded-md border border-input bg-background px-3 lg:h-10", tokens.input, tokens.focusRing);

export function NewClientForm({ initialName, onPicked, onCreated, onCancel }: {
  initialName: string;
  /** "בחר אותו" on an existing customer. */
  onPicked: (hit: Hit) => void;
  /** After a successful create. */
  onCreated: (hit: Hit) => void;
  onCancel: () => void;
}) {
  const session = useSalesSession();
  const { toast } = useToast();
  const baseId = useId();
  const [fields, setFields] = useState<Fields>(() => emptyFields(initialName.trim()));
  const [allDetails, setAllDetails] = useState(false);
  const [groups, setGroups] = useState<{ status: "loading" | "ready" | "error"; list: string[] }>({ status: "loading", list: [] });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<ServerConflict | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    listClientGroups(controller.signal).then(
      (list) => !controller.signal.aborted && setGroups({ status: "ready", list }),
      () => !controller.signal.aborted && setGroups({ status: "error", list: [] }),
    );
    return () => controller.abort();
  }, []);

  // Live duplicate check (300ms, ≥2 letters).
  const nameQuery = fields.customer_name.trim().length >= 2 ? fields.customer_name : "";
  const search = useCustomerSearch(nameQuery, { delay: 300, limit: 20 });
  const typedKey = duplicateKey(fields.customer_name);
  const similar = useMemo(() => {
    if (!search.customers || typedKey.length < 2) return [];
    const hits = [...search.customers.mine, ...search.customers.others];
    return hits
      .filter((hit) => {
        const key = duplicateKey(hit.name);
        return key && (key.includes(typedKey) || typedKey.includes(key));
      })
      .sort((a, b) => Number(duplicateKey(b.name) === typedKey) - Number(duplicateKey(a.name) === typedKey))
      .slice(0, 3);
  }, [search.customers, typedKey]);

  const set = (key: keyof Fields, value: string) => {
    setFields((prev) => ({ ...prev, [key]: value }));
    if (key === "customer_name") setConflict(null);
    setError(null);
  };

  const submit = async (allowSimilar: boolean) => {
    if (fields.customer_name.trim().length < 2) {
      setError(ERRORS.CLIENT_NAME_REQUIRED);
      return;
    }
    if (!fields.customer_group.trim()) {
      setError(ERRORS.CLIENT_GROUP_REQUIRED);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const area = AREA_OPTIONS.find((option) => option.code === fields.area_code);
      const input: PendingBinaClientInput = { ...fields, area: area?.label ?? null, allow_similar_name: allowSimilar };
      for (const key of Object.keys(input) as (keyof PendingBinaClientInput)[])
        if (typeof input[key] === "string" && (input[key] as string).trim() === "" && key !== "customer_name" && key !== "customer_group")
          (input as Record<string, unknown>)[key] = null;
      const client = await createClient(input);
      toast({ text: "הלקוח נוצר וממתין לבינה", tone: "success" });
      onCreated({
        client_ref: `local:${client.id}`,
        name: client.customer_name,
        code: client.bina_customer_code ?? null,
        local_client_id: client.id,
        group: client.customer_group,
        owner_id: session.user?.id ?? null,
        owner_name: session.user?.full_name ?? client.salesperson ?? null,
        is_mine: true,
      });
    } catch (reason) {
      if (reason instanceof SalesApiError && reason.code === "CLIENT_ALREADY_EXISTS") {
        const existing = reason.payload.existingClient as BinaClientMatch | undefined;
        setConflict({ kind: "exists", matches: existing ? [matchToHit(existing)] : similar.filter((hit) => duplicateKey(hit.name) === typedKey) });
      } else if (reason instanceof SalesApiError && reason.code === "CLIENT_SIMILAR_EXISTS") {
        const list = (reason.payload.similarClients as BinaClientMatch[] | undefined) ?? [];
        const existing = reason.payload.existingClient as BinaClientMatch | undefined;
        const matches = (list.length ? list : existing ? [existing] : []).map(matchToHit);
        setConflict({ kind: "similar", matches });
      } else {
        setError(reason instanceof SalesApiError ? ERRORS[reason.code] ?? "הלקוח לא נשמר. נסו שוב." : "הלקוח לא נשמר. נסו שוב.");
      }
    } finally {
      setSaving(false);
    }
  };

  const identicalLive = similar.some((hit) => duplicateKey(hit.name) === typedKey);
  const rows = conflict?.matches ?? similar;

  const textField = (key: keyof Fields, label: string, options: { ltr?: boolean; inputMode?: "tel" | "email" | "numeric"; type?: string; required?: boolean; autoFocus?: boolean } = {}) => (
    <label className="block space-y-1.5">
      <span className={fieldLabel}>
        {label}
        {options.required ? <span aria-hidden className="ms-0.5 text-red-600 dark:text-red-400">*</span> : null}
      </span>
      <input
        type={options.type ?? "text"}
        dir={options.ltr ? "ltr" : undefined}
        inputMode={options.inputMode}
        autoComplete="off"
        autoFocus={options.autoFocus}
        required={options.required}
        value={fields[key] ?? ""}
        onChange={(event) => set(key, event.target.value)}
        className={cn(inputClass, options.ltr && "text-right")}
      />
    </label>
  );

  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 lg:px-5">
        <fieldset disabled={saving} className="min-w-0 space-y-5">
          <div className="space-y-2">
            {textField("customer_name", "שם הלקוח", { required: true, autoFocus: !initialName })}
            {rows.length ? (
              <ul className="space-y-1" aria-live="polite">
                {rows.map((hit) => (
                  <li key={hit.client_ref} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[14px]">
                    <span className="min-w-0">
                      {conflict?.kind === "exists"
                        ? `הלקוח קיים, משויך ל-${hit.owner_name ?? "—"}`
                        : <>קיים לקוח בשם דומה: {hit.name} </>}
                    </span>
                    {conflict?.kind !== "exists" ? (
                      <>
                        <CodeChip code={hit.code} />
                        <span className="text-muted-foreground">· {hit.is_mine ? "שלי" : hit.owner_name ? ownerOf(hit.owner_name) : "—"}</span>
                      </>
                    ) : null}
                    <Button type="button" variant="link" className="h-auto min-h-11 p-0 text-[14px] lg:min-h-8" onClick={() => onPicked(hit)}>
                      בחר אותו
                    </Button>
                  </li>
                ))}
              </ul>
            ) : null}
            {conflict?.kind === "exists" && rows.length === 0 ? <p className="text-[14px]">כבר יש לקוח בשם הזה. חפשו אותו ובחרו מהרשימה.</p> : null}
          </div>

          <div className="space-y-1.5">
            <p id={`${baseId}-group`} className={fieldLabel}>
              קבוצת לקוח<span aria-hidden className="ms-0.5 text-red-600 dark:text-red-400">*</span>
            </p>
            {groups.status === "ready" && groups.list.length ? (
              <Select value={fields.customer_group || undefined} onValueChange={(value) => set("customer_group", value)}>
                <SelectTrigger aria-labelledby={`${baseId}-group`} className={cn("h-12 lg:h-10", tokens.input)}>
                  <SelectValue placeholder="בחרו קבוצה" />
                </SelectTrigger>
                <SelectContent dir="rtl" className="max-h-[50dvh]">
                  {groups.list.map((group) => <SelectItem key={group} value={group}>{group}</SelectItem>)}
                </SelectContent>
              </Select>
            ) : groups.status === "loading" ? (
              <div aria-hidden className="h-12 animate-pulse rounded-md bg-muted lg:h-10" />
            ) : (
              <input
                aria-labelledby={`${baseId}-group`}
                autoComplete="off"
                value={fields.customer_group}
                onChange={(event) => set("customer_group", event.target.value)}
                className={inputClass}
              />
            )}
          </div>

          {textField("phone", "טלפון", { ltr: true, inputMode: "tel", type: "tel" })}
          {textField("contact_person", "איש קשר")}

          <section className="border-t pt-3">
            <button
              type="button"
              aria-expanded={allDetails}
              onClick={() => setAllDetails((value) => !value)}
              className={cn("flex min-h-11 items-center gap-1.5 rounded text-[15px] font-medium lg:min-h-9 lg:text-sm", tokens.focusRing)}
            >
              כל הפרטים לבינה
              <ChevronDown className={cn("h-4 w-4 transition-transform", !allDetails && "rotate-90")} aria-hidden />
            </button>
            {allDetails ? (
              <div className="grid gap-4 pt-3 sm:grid-cols-2">
                {textField("legal_name", "שם החברה הרשמי")}
                <div className="space-y-1.5">
                  <p id={`${baseId}-area`} className={fieldLabel}>אזור</p>
                  <Select value={fields.area_code || undefined} onValueChange={(value) => set("area_code", value)}>
                    <SelectTrigger aria-labelledby={`${baseId}-area`} className={cn("h-12 lg:h-10", tokens.input)}>
                      <SelectValue placeholder="בחרו אזור" />
                    </SelectTrigger>
                    <SelectContent dir="rtl">
                      {AREA_OPTIONS.map((option) => <SelectItem key={option.code} value={option.code}>{option.label}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <p id={`${baseId}-status`} className={fieldLabel}>מצב הלקוח</p>
                  <Select value={fields.status || "פעיל"} onValueChange={(value) => set("status", value)}>
                    <SelectTrigger aria-labelledby={`${baseId}-status`} className={cn("h-12 lg:h-10", tokens.input)}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent dir="rtl">
                      {STATUS_OPTIONS.map((option) => <SelectItem key={option} value={option}>{option}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                {textField("customer_warehouse", "מחסן לקוח")}
                {textField("mobile", "טלפון נייד", { ltr: true, inputMode: "tel", type: "tel" })}
                {textField("email", "אימייל", { ltr: true, inputMode: "email", type: "email" })}
                {textField("address_line", "כתובת")}
                {textField("city", "עיר")}
                {textField("neighborhood", "שכונה")}
                {textField("po_box", "ת.ד.", { ltr: true })}
                {textField("postal_code", "מיקוד", { ltr: true, inputMode: "numeric" })}
                {textField("bookkeeping_no", "מספר הנה״ח", { ltr: true })}
                {textField("tax_id", "עוסק מורשה / ח.פ.", { ltr: true, inputMode: "numeric" })}
                <label className="block space-y-1.5 sm:col-span-2">
                  <span className={fieldLabel}>הערות</span>
                  <textarea
                    rows={3}
                    value={fields.notes}
                    onChange={(event) => set("notes", event.target.value)}
                    className={cn("block w-full resize-none rounded-md border border-input bg-background px-3 py-2", tokens.input, tokens.focusRing)}
                  />
                </label>
              </div>
            ) : null}
          </section>
        </fieldset>
      </div>

      <div className="sticky bottom-0 shrink-0 space-y-2 border-t bg-background px-4 py-3 pb-[max(env(safe-area-inset-bottom),0.75rem)] lg:px-5">
        {error ? <p role="alert" className="text-[14px]">{error}</p> : null}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            disabled={saving || conflict?.kind === "exists"}
            onClick={() => void submit(false)}
            className="h-12 flex-1 gap-2 text-[16px] lg:h-10 lg:min-w-36 lg:flex-none lg:text-sm"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
            הקמת לקוח
          </Button>
          {conflict?.kind === "similar" && !identicalLive ? (
            <Button type="button" variant="ghost" disabled={saving} onClick={() => void submit(true)} className="h-12 lg:h-10">
              צור בכל זאת
            </Button>
          ) : null}
          <Button type="button" variant="outline" disabled={saving} onClick={onCancel} className="ms-auto h-12 lg:h-10">ביטול</Button>
        </div>
      </div>
    </>
  );
}
