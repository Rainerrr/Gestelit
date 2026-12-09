"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRight, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { GestelitLogo } from "@/components/brand/gestelit-logo";
import { useAdminGuard } from "@/hooks/useAdminGuard";
import { fetchStationsAdminApi } from "@/lib/api/admin-management";
import type { Station } from "@/lib/types";
import { stationLoginUrl } from "@/lib/worker/station-param";
import { QrCode } from "@/app/admin/hr/complaints/_components/qr-code";
import { neutralButton } from "@/app/admin/hr/complaints/_components/complaint-ui";

const steps = [
  "סורקים את הקוד במצלמה של הטלפון או הטאבלט.",
  "מקלידים מספר עובד ולוחצים \"כניסה למשמרת\".",
  "התחנה הזו נפתחת לבד. בוחרים עבודה ומתחילים.",
];

type LoadState = "loading" | "ready" | "error";

const StationPoster = ({ station, url }: { station: Station; url: string }) => (
  <article className="mx-auto flex w-full max-w-[210mm] flex-col items-center gap-6 bg-white px-8 py-10 text-center text-black print:h-[270mm] print:w-[190mm] print:max-w-none print:justify-between print:break-after-page print:px-0 print:py-4 print:shadow-none print:last:break-after-auto">
    <header className="flex items-center gap-3">
      <span data-brand-logo>
        <GestelitLogo size="lg" />
      </span>
      <span className="text-2xl font-semibold">גסטליט</span>
    </header>
    <div className="space-y-2">
      <p className="text-xl font-medium text-neutral-700">כניסה למשמרת בתחנה</p>
      <h1 className="text-5xl font-bold leading-tight sm:text-6xl">
        <bdi>{station.name}</bdi>
      </h1>
      <p className="text-lg text-neutral-700">
        קוד תחנה:{" "}
        <bdi dir="ltr" className="num">
          {station.code}
        </bdi>
      </p>
    </div>
    <QrCode
      value={url}
      title={`קוד QR לכניסה בתחנה ${station.name}`}
      className="w-full max-w-[120mm] print:w-[120mm]"
    />
    <ol className="mx-auto w-full max-w-[150mm] space-y-2 text-right text-xl leading-8">
      {steps.map((step, index) => (
        <li key={step} className="flex gap-3">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 border-black text-base font-semibold">
            {index + 1}
          </span>
          <span>{step}</span>
        </li>
      ))}
    </ol>
    <footer className="text-base text-neutral-700">
      <p>בעיה בכניסה? פנו לאחראי המשמרת.</p>
    </footer>
  </article>
);

/** `only` = a station code: start with just that poster selected (from the ⋯ "הדפסת פוסטר" on תחנות). */
export const StationPosters = ({ origin, only }: { origin: string; only?: string }) => {
  const { hasAccess } = useAdminGuard();
  const [stations, setStations] = useState<Station[]>([]);
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [excludedIds, setExcludedIds] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    if (!hasAccess) return;
    let active = true;
    fetchStationsAdminApi()
      .then(({ stations: rows }) => {
        if (!active) return;
        const activeStations = rows
          .map((row) => row.station)
          .filter((station) => station.is_active)
          .sort((a, b) => a.name.localeCompare(b.name, "he"));
        setStations(activeStations);
        if (only && activeStations.some((station) => station.code === only)) {
          setExcludedIds(new Set(activeStations.filter((station) => station.code !== only).map((station) => station.id)));
        }
        setLoadState("ready");
      })
      .catch(() => {
        if (active) setLoadState("error");
      });
    return () => {
      active = false;
    };
  }, [hasAccess, only]);

  const selectedStations = useMemo(
    () => stations.filter((station) => !excludedIds.has(station.id)),
    [stations, excludedIds],
  );

  const handleToggle = (stationId: string, checked: boolean) => {
    setExcludedIds((previous) => {
      const next = new Set(previous);
      if (checked) next.delete(stationId);
      else next.add(stationId);
      return next;
    });
  };

  const handleSelectAll = () => setExcludedIds(new Set());
  const handleSelectNone = () => setExcludedIds(new Set(stations.map((station) => station.id)));

  return (
    <div dir="rtl" className="min-h-full bg-muted/40 p-4 print:bg-white print:p-0">
      <div className="mx-auto mb-4 max-w-[210mm] space-y-4 print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button asChild variant="outline" size="sm">
            <Link href="/admin/stations">
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
              חזרה לתחנות
            </Link>
          </Button>
          <Button
            size="sm"
            className={neutralButton}
            disabled={selectedStations.length === 0}
            onClick={() => window.print()}
          >
            <Printer className="h-4 w-4" aria-hidden="true" />
            הדפסת {selectedStations.length} פוסטרים
          </Button>
        </div>

        <section className="rounded-lg border border-border bg-card p-4">
          <h1 className="text-lg font-semibold text-foreground">פוסטרים עם QR לתחנות</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            פוסטר A4 לכל תחנה. הסריקה פותחת את מסך הכניסה של העובדים ואחרי הכניסה עוברת ישר לתחנה.
          </p>

          {loadState === "loading" ? (
            <p className="mt-4 text-sm text-muted-foreground">טוען תחנות...</p>
          ) : loadState === "error" ? (
            <p className="mt-4 text-sm text-red-600 dark:text-red-400">טעינת התחנות נכשלה. רעננו את הדף.</p>
          ) : stations.length === 0 ? (
            <p className="mt-4 text-sm text-muted-foreground">אין תחנות פעילות.</p>
          ) : (
            <>
              <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
                <span className="text-muted-foreground">
                  נבחרו {selectedStations.length} מתוך {stations.length} תחנות פעילות
                </span>
                <Button type="button" variant="ghost" size="sm" onClick={handleSelectAll}>
                  בחירת הכל
                </Button>
                <Button type="button" variant="ghost" size="sm" onClick={handleSelectNone}>
                  ניקוי
                </Button>
              </div>
              <ul className="mt-2 grid gap-2 sm:grid-cols-2">
                {stations.map((station) => {
                  const checkboxId = `poster-${station.id}`;
                  return (
                    <li key={station.id} className="flex items-center gap-2 rounded-md border border-border px-3 py-2">
                      <Checkbox
                        id={checkboxId}
                        checked={!excludedIds.has(station.id)}
                        onCheckedChange={(checked) => handleToggle(station.id, checked === true)}
                      />
                      <label htmlFor={checkboxId} className="flex min-w-0 flex-1 items-center justify-between gap-2 text-sm">
                        <span className="truncate font-medium text-foreground">{station.name}</span>
                        <bdi dir="ltr" className="num text-xs text-muted-foreground">
                          {station.code}
                        </bdi>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </section>
      </div>

      <div className="space-y-6 print:space-y-0">
        {selectedStations.map((station) => (
          <StationPoster key={station.id} station={station} url={stationLoginUrl(origin, station.code)} />
        ))}
      </div>
    </div>
  );
};
