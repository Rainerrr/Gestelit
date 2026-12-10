"use client";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { PRIMARY_ACTION } from "@/components/sales/status-dot";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { hebrewTimestamp } from "@/lib/format/hebrew";
import {
  ORIGIN_REGIONS,
  SUPPLIER_ROLES,
  originRegionLabels,
  supplierRoleLabels,
  type SupplierRoleRow,
} from "@/lib/procurement/supplier-roles";

type Supplier = Record<string, number | string | boolean | null>;
const selectClass = "h-10 w-full rounded-md border bg-background px-3 text-sm";
const empty = { supplier_code: "", role: "raw_material", origin_region: "unknown", notes: "" };

/** Plan 3.2 D: manual supplier roles, used by the procurement analysis and the AI. */
export function SupplierRolesEditor({ suppliers }: { suppliers: Supplier[] }) {
  const [roles, setRoles] = useState<SupplierRoleRow[]>([]);
  const [draft, setDraft] = useState(empty);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const nameOf = (code: number) => suppliers.find((supplier) => Number(supplier.supplier_code) === code)?.supplier_name ?? "ספק לא מזוהה";

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/admin/supplier-roles");
      if (!response.ok) throw Error();
      setRoles(((await response.json()) as { roles: SupplierRoleRow[] }).roles);
    } catch {
      setMessage("לא הצלחנו לטעון את סיווג הספקים.");
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const handleSave = async () => {
    setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/admin/supplier-roles", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(draft) });
      if (!response.ok) throw Error();
      setDraft(empty); setMessage("הסיווג נשמר"); await load();
    } catch {
      setMessage("השמירה נכשלה. בחרו ספק וסיווג.");
    } finally { setBusy(false); }
  };
  const handleRemove = async (code: number) => {
    setBusy(true); setMessage("");
    try {
      const response = await fetch(`/api/admin/supplier-roles?supplier_code=${code}`, { method: "DELETE" });
      if (!response.ok) throw Error();
      setMessage("הסיווג הוסר"); await load();
    } catch {
      setMessage("ההסרה נכשלה.");
    } finally { setBusy(false); }
  };

  return (
    <Card className="space-y-4 p-5">
      <div>
        <h2 className="text-lg font-semibold">סיווג ספקים</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          הסיווג מבדיל בין ספקי חומר גלם (למשל גלילים) לבין קבלני משנה (למשל עבודות למינציה). ניתוח הרכש והעוזר משתמשים בו לסינון. ספק בלי סיווג מוצג כלא מסווג.
        </p>
      </div>
      <div className="grid gap-4 md:grid-cols-4">
        <label className="text-sm">
          ספק
          <select className={selectClass} value={draft.supplier_code} onChange={(event) => setDraft({ ...draft, supplier_code: event.target.value })}>
            <option value="">בחירת ספק</option>
            {suppliers.map((supplier) => <option key={String(supplier.supplier_code)} value={String(supplier.supplier_code)}>{supplier.supplier_name} · {supplier.supplier_code}</option>)}
          </select>
        </label>
        <label className="text-sm">
          סיווג
          <select className={selectClass} value={draft.role} onChange={(event) => setDraft({ ...draft, role: event.target.value })}>
            {SUPPLIER_ROLES.map((role) => <option key={role} value={role}>{supplierRoleLabels[role]}</option>)}
          </select>
        </label>
        <label className="text-sm">
          מקור
          <select className={selectClass} value={draft.origin_region} onChange={(event) => setDraft({ ...draft, origin_region: event.target.value })}>
            {ORIGIN_REGIONS.map((region) => <option key={region} value={region}>{originRegionLabels[region]}</option>)}
          </select>
        </label>
        <label className="text-sm">
          הערות
          <Input value={draft.notes} maxLength={2000} onChange={(event) => setDraft({ ...draft, notes: event.target.value })} />
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button className={PRIMARY_ACTION} disabled={busy || !draft.supplier_code} onClick={() => void handleSave()}>שמירת סיווג</Button>
        {message && <p role="status" className="text-sm text-muted-foreground">{message}</p>}
      </div>
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full min-w-[640px] text-right text-sm">
          <thead className="bg-muted/40 text-xs text-muted-foreground">
            <tr>{["ספק", "קוד", "סיווג", "מקור", "הערות", "עודכן", ""].map((label, index) => <th key={index} className="p-2.5 font-medium">{label}</th>)}</tr>
          </thead>
          <tbody>
            {roles.map((row) => (
              <tr key={row.supplier_code} className="border-t">
                <td className="p-2.5">{nameOf(row.supplier_code)}</td>
                <td className="p-2.5"><bdi>{row.supplier_code}</bdi></td>
                <td className="p-2.5">{supplierRoleLabels[row.role] ?? row.role}</td>
                <td className="p-2.5">{originRegionLabels[row.origin_region] ?? row.origin_region}</td>
                <td className="max-w-[240px] truncate p-2.5 text-muted-foreground">{row.notes}</td>
                <td className="whitespace-nowrap p-2.5 text-muted-foreground">{hebrewTimestamp(row.updated_at) ?? ""}</td>
                <td className="whitespace-nowrap p-2.5">
                  <Button variant="ghost" size="sm" disabled={busy} onClick={() => setDraft({ supplier_code: String(row.supplier_code), role: row.role, origin_region: row.origin_region, notes: row.notes })}>עריכה</Button>
                  <Button variant="ghost" size="sm" disabled={busy} onClick={() => void handleRemove(row.supplier_code)}>הסרה</Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!roles.length && <p className="p-6 text-center text-sm text-muted-foreground">עדיין לא סווגו ספקים.</p>}
      </div>
    </Card>
  );
}
