"use client";

import { useCallback, useMemo, useState } from "react";
import { useToast } from "@/components/kit/feedback/toast";
import { tokens } from "@/components/kit/tokens";
import { cn } from "@/lib/utils";
import { SUPPLIER_TYPE_LABELS } from "@/lib/procurement/ledger";
import { SUPPLIER_ROLES, type OriginRegion, type SupplierRole, type SupplierRoleRow } from "@/lib/procurement/supplier-roles";
import { useJson } from "./use-json";

/**
 * Supplier role and origin, edited inline by purchasing and admin (spec §5.12 group-by ספק, §5.15). Writes go to
 * POST /api/admin/supplier-roles (purchasing allowed since F0; archive-first, no DELETE from these screens).
 * The notes already on file are kept on every save.
 */

export const ROLE_OPTIONS = SUPPLIER_ROLES.map((role) => ({ value: role, label: SUPPLIER_TYPE_LABELS[role] }));
export const ORIGIN_OPTIONS: { value: Exclude<OriginRegion, "unknown">; label: string }[] = [
  { value: "local", label: "מקומי" },
  { value: "import", label: "יבוא" },
];

export type RoleStore = {
  /** Current role row (server + saved overrides). */
  get: (code: number | null | undefined) => SupplierRoleRow | null;
  save: (code: number, patch: { role?: SupplierRole; origin_region?: OriginRegion }) => Promise<boolean>;
  saving: ReadonlySet<number>;
  loading: boolean;
  error: string | null;
  retry: () => void;
  version: number;
};

export function useSupplierRoles(): RoleStore {
  const { data, loading, error, retry } = useJson<{ roles: SupplierRoleRow[] }>("/api/admin/supplier-roles", { errorText: "לא הצלחנו לטעון את סיווג הספקים." });
  const [overrides, setOverrides] = useState<Map<number, SupplierRoleRow>>(() => new Map());
  const [saving, setSaving] = useState<Set<number>>(() => new Set());
  const { toast } = useToast();

  const base = useMemo(() => new Map((data?.roles ?? []).map((row) => [Number(row.supplier_code), row])), [data]);
  const get = useCallback((code: number | null | undefined) => (code == null ? null : overrides.get(Number(code)) ?? base.get(Number(code)) ?? null), [base, overrides]);

  const save = useCallback(async (code: number, patch: { role?: SupplierRole; origin_region?: OriginRegion }) => {
    const current = get(code);
    const role = patch.role ?? current?.role;
    if (!role) return false;
    const body = { supplier_code: code, role, origin_region: patch.origin_region ?? current?.origin_region ?? "unknown", notes: current?.notes ?? "" };
    setSaving((prev) => new Set(prev).add(code));
    try {
      const response = await fetch("/api/admin/supplier-roles", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!response.ok) throw Error(String(response.status));
      const saved = (await response.json()) as SupplierRoleRow;
      setOverrides((prev) => new Map(prev).set(code, saved));
      toast({ text: "הסיווג נשמר", tone: "success" });
      return true;
    } catch {
      toast({ text: "השמירה נכשלה. נסו שוב.", tone: "danger" });
      return false;
    } finally {
      setSaving((prev) => {
        const next = new Set(prev);
        next.delete(code);
        return next;
      });
    }
  }, [get, toast]);

  return { get, save, saving, loading, error, retry, version: overrides.size };
}

const selectClass = "h-7 w-full min-w-0 rounded border border-transparent bg-transparent px-1 text-[16px] hover:border-input focus:border-input lg:text-[13px]";

/** Role select; "לא מסווג" is shown in amber while no role is on file. */
export function RoleSelect({ code, store, className }: { code: number | null; store: RoleStore; className?: string }) {
  if (code == null) return <span className="text-ink-3">—</span>;
  const row = store.get(code);
  return (
    <select
      aria-label="סוג ספק"
      data-row-stop
      value={row?.role ?? ""}
      disabled={store.saving.has(code)}
      onChange={(event) => event.target.value && void store.save(code, { role: event.target.value as SupplierRole })}
      className={cn(selectClass, !row && "text-due", tokens.focusRing, className)}
    >
      {!row ? <option value="">לא מסווג</option> : null}
      {ROLE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  );
}

/** Origin select; needs a role first (the classification row requires one). */
export function OriginSelect({ code, store, className }: { code: number | null; store: RoleStore; className?: string }) {
  if (code == null) return <span className="text-ink-3">—</span>;
  const row = store.get(code);
  const value = row?.origin_region && row.origin_region !== "unknown" ? row.origin_region : "";
  return (
    <select
      aria-label="מקור"
      data-row-stop
      value={value}
      disabled={!row || store.saving.has(code)}
      title={row ? undefined : "בחרו קודם סוג ספק"}
      onChange={(event) => void store.save(code, { origin_region: (event.target.value || "unknown") as OriginRegion })}
      className={cn(selectClass, !value && "text-ink-3", tokens.focusRing, className)}
    >
      <option value="">—</option>
      {ORIGIN_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  );
}
