"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Download, Inbox, Paperclip, QrCode, RotateCcw } from "lucide-react";
import { AdminLayout } from "@/app/admin/_components/admin-layout";
import { AdminPageHeader } from "@/app/admin/_components/admin-page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  COMPLAINT_CATEGORIES,
  COMPLAINT_STATUSES,
  complaintCategoryLabels,
  complaintStatusDot,
  complaintStatusLabels,
} from "@/lib/complaints/rules";
import { cn } from "@/lib/utils";
import {
  categoryLabel,
  ComplaintStatusBadge,
  fieldFocus,
  formatComplaintDate,
  nativeSelect,
} from "./_components/complaint-ui";

type ListItem = {
  id: string;
  public_ref: string;
  category: string;
  is_anonymous: boolean;
  status: string;
  received_by_name: string | null;
  assigned_to_name: string | null;
  created_at: string;
  updated_at: string;
  has_attachment: boolean;
};

type Filters = { status: string; category: string; from: string; to: string };
const emptyFilters: Filters = { status: "", category: "", from: "", to: "" };

const toQuery = (filters: Filters) => {
  const params = new URLSearchParams();
  Object.entries(filters).forEach(([key, value]) => {
    if (value) params.set(key, value);
  });
  return params.toString();
};

export default function EmployeeComplaintsPage() {
  const router = useRouter();
  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [items, setItems] = useState<ListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const query = toQuery(filters);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch(`/api/admin/hr/complaints${query ? `?${query}` : ""}`, {
        cache: "no-store",
      });
      if (!response.ok) throw new Error();
      const data = await response.json();
      setItems(data.complaints ?? []);
    } catch {
      setError("לא ניתן לטעון את הפניות. נסו לרענן.");
    } finally {
      setLoading(false);
    }
  }, [query]);

  useEffect(() => {
    void load();
  }, [load]);

  const counts = useMemo(() => {
    const result: Record<string, number> = {};
    items.forEach((item) => {
      result[item.status] = (result[item.status] ?? 0) + 1;
    });
    return result;
  }, [items]);

  const hasFilters = query.length > 0;

  return (
    <AdminLayout
      header={
        <AdminPageHeader
          icon={Inbox}
          title="תלונות עובדים"
          actions={
            <div className="flex gap-2">
              <Button asChild variant="outline" size="sm">
                <a href={`/api/admin/hr/complaints/export${query ? `?${query}` : ""}`}>
                  <Download className="h-4 w-4" aria-hidden="true" />
                  ייצוא CSV
                </a>
              </Button>
              <Button asChild variant="outline" size="sm">
                <Link href="/admin/hr/complaints/poster">
                  <QrCode className="h-4 w-4" aria-hidden="true" />
                  פוסטר QR
                </Link>
              </Button>
            </div>
          }
        />
      }
    >
      <div dir="rtl" className="space-y-4">
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
          פניות שהגיעו מטופס ה-QR. פנייה אנונימית נשמרת בלי שם, טלפון או מספר עובד. הייצוא כולל את כל
          ההיסטוריה של כל פנייה.
        </p>

        <section className="rounded-lg border bg-card">
          <div className="grid gap-3 border-b p-3 sm:grid-cols-2 lg:grid-cols-[repeat(4,minmax(0,1fr))_auto]">
            <label className="text-xs text-muted-foreground">
              סטטוס
              <select
                className={cn("mt-1", nativeSelect)}
                value={filters.status}
                onChange={(e) => setFilters({ ...filters, status: e.target.value })}
              >
                <option value="">הכול</option>
                {COMPLAINT_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {complaintStatusLabels[s]}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs text-muted-foreground">
              נושא
              <select
                className={cn("mt-1", nativeSelect)}
                value={filters.category}
                onChange={(e) => setFilters({ ...filters, category: e.target.value })}
              >
                <option value="">הכול</option>
                {COMPLAINT_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {complaintCategoryLabels[c]}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs text-muted-foreground">
              מתאריך
              <Input
                type="date"
                className={cn("mt-1 md:h-9", fieldFocus)}
                value={filters.from}
                onChange={(e) => setFilters({ ...filters, from: e.target.value })}
              />
            </label>
            <label className="text-xs text-muted-foreground">
              עד תאריך
              <Input
                type="date"
                className={cn("mt-1 md:h-9", fieldFocus)}
                value={filters.to}
                onChange={(e) => setFilters({ ...filters, to: e.target.value })}
              />
            </label>
            <div className="flex items-end">
              <Button
                variant="ghost"
                size="sm"
                className="h-9"
                disabled={!hasFilters}
                onClick={() => setFilters(emptyFilters)}
              >
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                ניקוי
              </Button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-1 border-b px-3 py-2 text-xs text-muted-foreground">
            <span>{loading ? "טוענים…" : `${items.length} פניות`}</span>
            {COMPLAINT_STATUSES.filter((s) => counts[s]).map((s) => (
              <span key={s} className="inline-flex items-center gap-1.5">
                <span className={cn("h-2 w-2 rounded-full", complaintStatusDot[s])} aria-hidden="true" />
                {complaintStatusLabels[s]} {counts[s]}
              </span>
            ))}
          </div>

          {error ? (
            <p role="alert" className="p-4 text-sm text-red-700">
              {error}
            </p>
          ) : !loading && items.length === 0 ? (
            <p className="p-6 text-center text-sm text-muted-foreground">
              {hasFilters ? "אין פניות שמתאימות לסינון." : "עדיין לא התקבלו פניות."}
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-right">מספר פנייה</TableHead>
                  <TableHead className="text-right">נפתחה</TableHead>
                  <TableHead className="text-right">נושא</TableHead>
                  <TableHead className="text-right">סוג</TableHead>
                  <TableHead className="text-right">סטטוס</TableHead>
                  <TableHead className="text-right">התקבלה על ידי</TableHead>
                  <TableHead className="text-right">אחראי טיפול</TableHead>
                  <TableHead className="text-right">עדכון אחרון</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((item) => (
                  <TableRow
                    key={item.id}
                    className="cursor-pointer"
                    onClick={() => router.push(`/admin/hr/complaints/${item.id}`)}
                  >
                    <TableCell className="whitespace-nowrap font-mono">
                      <Link
                        href={`/admin/hr/complaints/${item.id}`}
                        className="underline-offset-4 hover:underline"
                        dir="ltr"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {item.public_ref}
                      </Link>
                      {item.has_attachment && (
                        <Paperclip
                          className="ms-2 inline h-3.5 w-3.5 text-muted-foreground"
                          aria-label="יש תמונה"
                        />
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{formatComplaintDate(item.created_at)}</TableCell>
                    <TableCell className="whitespace-nowrap">{categoryLabel(item.category)}</TableCell>
                    <TableCell className="whitespace-nowrap">{item.is_anonymous ? "אנונימית" : "מזוהה"}</TableCell>
                    <TableCell>
                      <ComplaintStatusBadge status={item.status} />
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{item.received_by_name ?? "—"}</TableCell>
                    <TableCell className="whitespace-nowrap">{item.assigned_to_name ?? "—"}</TableCell>
                    <TableCell className="whitespace-nowrap">{formatComplaintDate(item.updated_at)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </section>
      </div>
    </AdminLayout>
  );
}
