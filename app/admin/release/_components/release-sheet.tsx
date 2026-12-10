"use client";

import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DatePicker } from "@/components/ui/date-picker";
import { dateKey } from "@/components/ui/hebrew-calendar";
import { IdCell } from "@/components/kit/data/cells";
import { StatusMark } from "@/components/kit/data/status-mark";
import { InlineError, SkeletonRows } from "@/components/kit/data/states";
import { kit, tokens } from "@/components/kit/tokens";
import { cn } from "@/lib/utils";
import { binaStatus, date, int } from "@/lib/format/display";
import { fetchBinaWorkOrderDetailApi, importBinaWorkOrderApi } from "@/lib/api/bina";
import { instantToReleaseDate } from "@/lib/data/job-release";
import type { PipelinePresetWithSteps, Station } from "@/lib/types";
import { moveStation, releaseErrorText, routePayload, type ReleaseRow, type RouteStation } from "./release-data";

/**
 * Release sheet (admin spec §5.6): 480px from the left. The only inputs are the route template, the station order
 * as chips in reading order (drag, or ‹ ›), and the start date. Per PKA it shows one line of BINA context, the
 * product title, files and materials, and the blockers/warnings one line each. A batch applies the same route to
 * every selected PKA; each PKA is confirmed on its own before "שחרור לרצפה" (the primary).
 * Nothing here writes to BINA: release creates the Gestelit job through the reviewed import.
 */

type AnyRow = Record<string, unknown>;

type Material = { key: string; name: string; itemCode: string | null; requiredQuantity: number | null; openPurchaseQuantity: number | null; suppliers: string[] };

type Entry = {
  row: ReleaseRow;
  detail: AnyRow | null;
  detailError: boolean;
  preview: AnyRow | null;
  previewError: string | null;
  confirmed: boolean;
  result: { jobId: string; jobNumber: string; releaseAt: string | null } | null;
  releaseError: string | null;
};

const asMaterials = (detail: AnyRow | null): Material[] =>
  (Array.isArray(detail?.materials) ? (detail.materials as AnyRow[]) : []).map((material, index) => ({
    key: String(material.key ?? index),
    name: String(material.name || "פריט ללא שם"),
    itemCode: material.itemCode ? String(material.itemCode) : null,
    requiredQuantity: typeof material.requiredQuantity === "number" ? material.requiredQuantity : null,
    openPurchaseQuantity: typeof material.openPurchaseQuantity === "number" ? material.openPurchaseQuantity : null,
    suppliers: Array.isArray(material.suppliers) ? (material.suppliers as unknown[]).map(String) : [],
  }));

type FileItem = { name: string; path: string | null };

/** Files of the PKA when BINA links them; until then (Q9) the reason goes in the "—" tooltip. */
const filesOf = (detail: AnyRow | null): { items: FileItem[]; reason: string } => {
  const files = (detail?.files ?? null) as AnyRow | null;
  const items = (Array.isArray(files?.items) ? (files.items as AnyRow[]) : []).map((file) => ({
    name: String(file.name ?? file.path ?? "קובץ"),
    path: file.path ? String(file.path) : null,
  }));
  return { items, reason: String(files?.reason ?? "רשימת הקבצים אינה זמינה כרגע. יש לבדוק את הקבצים ב-BINA.") };
};

async function readJson(response: Response, fallback: string) {
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof payload.error === "string" ? payload.error : fallback);
  return payload;
}

export function ReleaseSheet({ rows, open, onOpenChange, initialPresetId, onReleased }: {
  rows: ReleaseRow[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialPresetId?: string | null;
  onReleased: () => void;
}) {
  const [presets, setPresets] = useState<PipelinePresetWithSteps[]>([]);
  const [stations, setStations] = useState<Station[]>([]);
  const [optionsError, setOptionsError] = useState<string | null>(null);
  const [optionsLoading, setOptionsLoading] = useState(true);
  const [presetId, setPresetId] = useState<string>("none");
  const [route, setRoute] = useState<RouteStation[]>([]);
  const [releaseDate, setReleaseDate] = useState("");
  // The parent remounts the sheet (key) for every new selection, so these start fresh.
  const [entries, setEntries] = useState<Entry[]>(() => rows.map((row) => ({ row, detail: null, detailError: false, preview: null, previewError: null, confirmed: false, result: null, releaseError: null })));
  const [busy, setBusy] = useState<"preview" | "release" | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const dragIndex = useRef<number | null>(null);

  const rowKey = rows.map((row) => row.bina_id).join("|");

  /** Any change to the route or the date invalidates the previews and the confirmations. */
  const invalidate = () => setEntries((current) => current.map((entry) => ({ ...entry, preview: null, previewError: null, confirmed: false })));

  const applyPreset = (preset: PipelinePresetWithSteps) => {
    setPresetId(preset.id);
    setRoute([...preset.steps].sort((a, b) => a.position - b.position).map((step) => ({
      id: step.station_id,
      name: step.station?.name ?? "תחנה",
      approval: Boolean(step.requires_first_product_approval),
    })));
    invalidate();
  };

  // Templates and stations once per open; the PKA details per selection.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    if (!presets.length && !stations.length) {
      Promise.all([
        fetch("/api/admin/pipeline-presets", { credentials: "include" }).then((response) => readJson(response, "PIPELINE_PRESETS_FAILED")),
        fetch("/api/admin/pipeline-presets/available-stations", { credentials: "include" }).then((response) => readJson(response, "PIPELINE_STATIONS_FAILED")),
      ])
        .then(([presetData, stationData]) => {
          if (cancelled) return;
          const loaded: PipelinePresetWithSteps[] = Array.isArray(presetData.presets) ? presetData.presets : [];
          setPresets(loaded);
          setStations(Array.isArray(stationData.stations) ? stationData.stations : []);
          setOptionsError(null);
          if (initialPresetId) {
            const preset = loaded.find((entry) => entry.id === initialPresetId);
            if (preset) applyPreset(preset);
            else setFormError("התבנית שנבחרה אינה זמינה. בחרו תבנית פעילה.");
          }
        })
        .catch(() => {
          if (!cancelled) setOptionsError("לא הצלחנו לטעון את תבניות המסלול והתחנות.");
        })
        .finally(() => {
          if (!cancelled) setOptionsLoading(false);
        });
    }
    for (const row of rows) {
      fetchBinaWorkOrderDetailApi(row.bina_id)
        .then((detail) => {
          if (!cancelled) setEntries((current) => current.map((entry) => (entry.row.bina_id === row.bina_id ? { ...entry, detail: detail as AnyRow } : entry)));
        })
        .catch(() => {
          if (!cancelled) setEntries((current) => current.map((entry) => (entry.row.bina_id === row.bina_id ? { ...entry, detailError: true } : entry)));
        });
    }
    return () => { cancelled = true; };
  }, [open, rowKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const stationName = (id: string) => stations.find((station) => station.id === id)?.name ?? "תחנה";
  const selectedPreset = presets.find((preset) => preset.id === presetId) ?? null;
  const presetOrder = useMemo(
    () => (selectedPreset ? { id: selectedPreset.id, stationIds: [...selectedPreset.steps].sort((a, b) => a.position - b.position).map((step) => step.station_id) } : null),
    [selectedPreset],
  );
  const routeEdited = Boolean(presetOrder) && routePayload(route, presetOrder).pipeline_preset_id === null;


  const handlePreset = (value: string) => {
    if (value === "none") {
      setPresetId("none");
      setRoute([]);
      invalidate();
      return;
    }
    const preset = presets.find((entry) => entry.id === value);
    if (preset) applyPreset(preset);
  };

  const handleMove = (from: number, to: number) => {
    setRoute((current) => moveStation(current, from, to));
    invalidate();
  };
  const handleRemove = (index: number) => {
    setRoute((current) => current.filter((_, position) => position !== index));
    invalidate();
  };
  const handleAdd = (id: string) => {
    if (route.some((station) => station.id === id)) return;
    setRoute((current) => [...current, { id, name: stationName(id), approval: false }]);
    invalidate();
  };
  const handleDrop = (event: DragEvent, to: number) => {
    event.preventDefault();
    if (dragIndex.current !== null) handleMove(dragIndex.current, to);
    dragIndex.current = null;
  };

  const payloadBase = () => ({ ...routePayload(route, presetOrder), release_date: releaseDate || null });

  const handlePreview = async () => {
    if (!route.length) {
      setFormError("בחרו תבנית מסלול או לפחות תחנה אחת.");
      return;
    }
    setFormError(null);
    setBusy("preview");
    const base = payloadBase();
    const pending = entries.filter((entry) => !entry.result);
    const results = await Promise.all(pending.map(async (entry) => {
      try {
        const preview = await importBinaWorkOrderApi(entry.row.bina_id, { ...base, dryRun: true }) as AnyRow;
        return { id: entry.row.bina_id, preview, error: null };
      } catch (error) {
        return { id: entry.row.bina_id, preview: null, error: releaseErrorText(error instanceof Error ? error.message : "") };
      }
    }));
    setEntries((current) => current.map((entry) => {
      const found = results.find((result) => result.id === entry.row.bina_id);
      return found ? { ...entry, preview: found.preview, previewError: found.error, confirmed: false, releaseError: null } : entry;
    }));
    setBusy(null);
  };

  const releasable = entries.filter((entry) => !entry.result && entry.preview && entry.preview.canImport === true && entry.confirmed);

  const handleRelease = async () => {
    setBusy("release");
    const base = payloadBase();
    for (const entry of releasable) {
      try {
        const result = await importBinaWorkOrderApi(entry.row.bina_id, {
          ...base,
          dryRun: false,
          previewHash: typeof entry.preview?.previewHash === "string" ? entry.preview.previewHash : undefined,
          readinessConfirmed: true,
        }) as AnyRow;
        const job = (result.job ?? {}) as AnyRow;
        setEntries((current) => current.map((item) => (item.row.bina_id === entry.row.bina_id
          ? { ...item, result: { jobId: String(job.id ?? ""), jobNumber: String(job.job_number ?? entry.row.work_order_id ?? ""), releaseAt: typeof job.release_at === "string" ? job.release_at : null }, releaseError: null }
          : item)));
      } catch (error) {
        const message = releaseErrorText(error instanceof Error ? error.message : "");
        setEntries((current) => current.map((item) => (item.row.bina_id === entry.row.bina_id ? { ...item, releaseError: message, confirmed: false } : item)));
      }
    }
    setBusy(null);
    onReleased();
  };

  const allDone = entries.length > 0 && entries.every((entry) => entry.result);
  const availableToAdd = stations.filter((station) => !route.some((entry) => entry.id === station.id));

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="left" dir="rtl" className="flex w-full flex-col gap-0 p-0 sm:max-w-[480px]">
        <div className="border-b px-5 py-4">
          <SheetTitle className="text-[17px] font-semibold">
            {rows.length === 1 ? <>שחרור פק״ע <bdi dir="ltr" className="num">{rows[0]?.work_order_id ?? ""}</bdi></> : `שחרור ${int(rows.length)} פק״עות`}
          </SheetTitle>
          <SheetDescription className="mt-1 text-[13px] text-muted-foreground">
            כל התחנות במסלול יראו את העבודה. ב-BINA לא משתנה דבר.
          </SheetDescription>
        </div>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {/* 1. Route template */}
          <section className="space-y-2">
            <h3 className={kit.sectionTitle}>מסלול תחנות</h3>
            {optionsError ? <InlineError text={optionsError} /> : null}
            <Select value={presetId} onValueChange={handlePreset} disabled={optionsLoading || busy !== null}>
              <SelectTrigger className="h-9" aria-label="תבנית מסלול">
                <SelectValue placeholder={optionsLoading ? "טוען תבניות…" : "בחרו תבנית מסלול"} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">ללא תבנית: בחירת תחנות ידנית</SelectItem>
                {presets.map((preset) => (
                  <SelectItem key={preset.id} value={preset.id}>{preset.name} ({int(preset.steps?.length ?? 0)} תחנות)</SelectItem>
                ))}
              </SelectContent>
            </Select>

            {/* 2. Station order as chips, in reading order */}
            {route.length ? (
              <ol className="flex flex-wrap items-center gap-1.5" aria-label="סדר התחנות">
                {route.map((station, index) => (
                  <li
                    key={station.id}
                    draggable={busy === null}
                    onDragStart={() => { dragIndex.current = index; }}
                    onDragOver={(event) => event.preventDefault()}
                    onDrop={(event) => handleDrop(event, index)}
                    className="inline-flex h-8 cursor-grab items-center gap-0.5 rounded-md border bg-card pe-0.5 ps-2 text-[13px] active:cursor-grabbing"
                  >
                    <span className="num text-ink-3">{index + 1}.</span>
                    <span className="ms-1">{station.name}</span>
                    {station.approval ? <span className="ms-1 text-[11px] text-muted-foreground" title="נדרש אישור מוצר ראשון">· אישור</span> : null}
                    <button type="button" aria-label={`הזזת ${station.name} אחורה`} disabled={index === 0} onClick={() => handleMove(index, index - 1)} className={cn("flex h-7 w-6 items-center justify-center rounded text-ink-3 hover:bg-sunken disabled:opacity-30", tokens.focusRing)}>
                      <ChevronRight className="h-3.5 w-3.5" aria-hidden />
                    </button>
                    <button type="button" aria-label={`הזזת ${station.name} קדימה`} disabled={index === route.length - 1} onClick={() => handleMove(index, index + 1)} className={cn("flex h-7 w-6 items-center justify-center rounded text-ink-3 hover:bg-sunken disabled:opacity-30", tokens.focusRing)}>
                      <ChevronLeft className="h-3.5 w-3.5" aria-hidden />
                    </button>
                    <button type="button" aria-label={`הסרת ${station.name}`} onClick={() => handleRemove(index)} className={cn("flex h-7 w-6 items-center justify-center rounded text-ink-3 hover:bg-sunken", tokens.focusRing)}>
                      <X className="h-3 w-3" aria-hidden />
                    </button>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="text-[13px] text-ink-3">עוד לא נבחרו תחנות.</p>
            )}
            {availableToAdd.length ? (
              <ul className="flex flex-wrap items-center gap-1.5" aria-label="הוספת תחנה למסלול">
                {availableToAdd.map((station) => (
                  <li key={station.id}>
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => handleAdd(station.id)}
                      aria-label={`הוספת ${station.name}`}
                      className={cn("inline-flex h-7 items-center gap-1 rounded-md border border-dashed px-2 text-[12px] text-muted-foreground hover:bg-sunken hover:text-foreground disabled:opacity-50", tokens.focusRing)}
                    >
                      + {station.name}
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            <div className="flex flex-wrap items-center gap-2">
              <Link href={`/admin/workflows${rows[0] ? `?binaId=${encodeURIComponent(rows[0].bina_id)}` : ""}`} className="text-[13px] text-primary underline-offset-2 hover:underline">בניית מסלול חדש</Link>
            </div>
            {routeEdited ? <p className="text-[12px] text-ink-3">הסדר שונה מהתבנית: העבודה תשוחרר עם הסדר שבחרתם.</p> : null}
          </section>

          {/* 3. Start date */}
          <section className="space-y-2">
            <h3 className={kit.sectionTitle} title="ריק או היום: העובדים רואים מיד. תאריך עתידי: העבודה מוסתרת מהתחנות עד תחילת אותו יום.">כניסה לייצור <span aria-hidden className="text-ink-3">ⓘ</span></h3>
            <div className="w-56 rounded-md border bg-card">
              <DatePicker
                id="release-date"
                label="תאריך כניסה לייצור"
                placeholder="מיד עם השחרור"
                allowPast={false}
                value={releaseDate ? new Date(`${releaseDate}T12:00:00`) : undefined}
                onChange={(value) => { setReleaseDate(value ? dateKey(value) : ""); invalidate(); }}
              />
            </div>
          </section>

          {/* Per PKA: context, title, files, materials, blockers, confirmation */}
          <section className="space-y-3">
            <h3 className={kit.sectionTitle}>{rows.length === 1 ? "הפק״ע" : `הפק״עות (${int(rows.length)})`}</h3>
            <ul className="divide-y rounded-lg border">
              {entries.map((entry) => (
                <ReleaseEntry
                  key={entry.row.bina_id}
                  entry={entry}
                  stationName={stationName}
                  onConfirm={(confirmed) => setEntries((current) => current.map((item) => (item.row.bina_id === entry.row.bina_id ? { ...item, confirmed } : item)))}
                />
              ))}
            </ul>
          </section>
          {formError ? <p role="alert" className="text-[13px] text-late">{formError}</p> : null}
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t px-5 py-3">
          {allDone ? (
            <Button onClick={() => onOpenChange(false)}>סגירה</Button>
          ) : (
            <>
              <Button onClick={() => void handleRelease()} disabled={busy !== null || releasable.length === 0}>
                {busy === "release" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                שחרור לרצפה{releasable.length > 1 ? ` (${int(releasable.length)})` : ""}
              </Button>
              <Button variant="outline" onClick={() => void handlePreview()} disabled={busy !== null || !route.length}>
                {busy === "preview" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                בדיקת תצוגה מקדימה
              </Button>
              <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy !== null}>ביטול</Button>
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function ReleaseEntry({ entry, stationName, onConfirm }: { entry: Entry; stationName: (id: string) => string; onConfirm: (confirmed: boolean) => void }) {
  const { row, detail, preview, result } = entry;
  const workOrder = (preview?.workOrder ?? null) as AnyRow | null;
  const title = String(workOrder?.title ?? row.title ?? "") || null;
  const materials = asMaterials(detail);
  const files = filesOf(detail);
  const blockers = Array.isArray(preview?.blockers) ? (preview.blockers as unknown[]).map(String) : row.blockers;
  const warnings = Array.isArray(preview?.warnings) ? (preview.warnings as unknown[]).map(String) : [];
  const previewRoute = Array.isArray(preview?.route) ? (preview.route as AnyRow[]) : [];

  return (
    <li className="space-y-2 px-3 py-3 text-[13px]">
      <div className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 truncate font-medium">
          <IdCell value={row.work_order_id} /> · {row.customer_name ?? "—"}
        </span>
        <span className="shrink-0 text-muted-foreground num">{row.bina_quantity ? `${int(row.bina_quantity)} יח׳` : "—"}</span>
      </div>
      <p className="text-muted-foreground">
        BINA: {binaStatus(row.status_text) || "ללא סטטוס"}
        {row.due_at ? ` · אספקה ${date(row.due_at)}` : ""}
        {row.received_at ? ` · התקבלה ${date(row.received_at)}` : ""}
      </p>
      {title ? <p className="font-medium">{title}</p> : null}

      {result ? (
        <p className="text-foreground">
          שוחררה לרצפה כעבודה <Link href={`/admin/jobs?job=${encodeURIComponent(result.jobNumber || result.jobId)}`} className="text-primary underline-offset-2 hover:underline"><bdi dir="ltr" className="num">{result.jobNumber}</bdi></Link>
          {result.releaseAt ? ` · כל התחנות במסלול יראו את העבודה מ-${date(instantToReleaseDate(result.releaseAt))}` : " · כל התחנות במסלול רואות אותה עכשיו"}
        </p>
      ) : (
        <>
          {!detail && !entry.detailError ? <SkeletonRows count={2} variant="line" /> : null}
          {entry.detailError ? <p className="text-ink-3">פרטי החומרים לא נטענו מ-BINA.</p> : null}
          {detail ? (
            <div className="space-y-1">
              <p className="text-[12px] font-semibold text-muted-foreground">קבצים</p>
              {files.items.length ? (
                <ul className="space-y-0.5">
                  {files.items.map((file) => (
                    <li key={`${file.name}-${file.path ?? ""}`} className="flex flex-wrap items-baseline gap-x-2">
                      <span>{file.name}</span>
                      {file.path ? <bdi dir="ltr" className="truncate text-[12px] text-ink-3">{file.path}</bdi> : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-muted-foreground" title={files.reason}>— <span className="text-[12px] text-ink-3">לא מקושר עדיין, בדקו ב-BINA</span></p>
              )}
              <p className="pt-1 text-[12px] font-semibold text-muted-foreground" title={materials.length ? "כמויות החומר ביחידות של BINA (לעיתים גליונות), לא ביחידות המוצר המוגמר." : undefined}>חומרים</p>
              {materials.length ? (
                <ul className="space-y-0.5">
                  {materials.map((material) => (
                    <li key={material.key} className="flex flex-wrap items-baseline gap-x-2">
                      <span>{material.name}</span>
                      {material.itemCode ? <bdi dir="ltr" className="num text-[12px] text-ink-3">{material.itemCode}</bdi> : null}
                      {material.requiredQuantity !== null ? <span className="num text-muted-foreground">{int(material.requiredQuantity)}</span> : null}
                      {material.openPurchaseQuantity ? (
                        <StatusMark tone="due" text={`ברכש פתוח: ${int(material.openPurchaseQuantity)}${material.suppliers.length ? ` · ${material.suppliers.join(", ")}` : ""}`} />
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-muted-foreground">— <span className="text-[12px] text-ink-3">BINA לא רשם שורות חומר או בקשות רכש פתוחות לפק״ע הזו</span></p>
              )}
            </div>
          ) : null}

          {blockers.map((text) => <p key={text} className="text-late">{text}</p>)}
          {entry.previewError ? <p role="alert" className="text-late">{entry.previewError}</p> : null}
          {entry.releaseError ? <p role="alert" className="text-late">{entry.releaseError}</p> : null}

          {preview ? (
            <div className="space-y-1.5 border-t pt-2">
              <p>
                תצוגה מקדימה: מוצר מוגמר אחד · <span className="num">{int(preview.plannedQuantity)}</span> יחידות בכמות BINA · {previewRoute.map((step) => stationName(String(step.station_id))).join(" ← ")}
              </p>
              <p className="text-muted-foreground">
                {typeof preview.releaseAt === "string" && preview.releasedNow === false
                  ? `כניסה לייצור: ${date(instantToReleaseDate(preview.releaseAt))}. עד אז העבודה לא תופיע בתחנות.`
                  : "כניסה לייצור: מיד עם השחרור."}
              </p>
              {warnings.map((text) => <p key={text} className="text-[12px] text-ink-3">{text}</p>)}
              {preview.canImport === true ? (
                <label className="flex items-start gap-2">
                  <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[hsl(var(--primary))]" checked={entry.confirmed} onChange={(event) => onConfirm(event.target.checked)} />
                  <span>אימתתי את הכמות, המוצר, סדר התחנות, הקבצים והחומרים הדרושים להתחלת העבודה.</span>
                </label>
              ) : null}
            </div>
          ) : null}
        </>
      )}
    </li>
  );
}
