import Link from "next/link";
import { GestelitLogo } from "@/components/brand/gestelit-logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  complaintPublicStatusText,
  complaintStatusDot,
  complaintStatusLabels,
  normalizePublicRef,
  type ComplaintStatus,
} from "@/lib/complaints/rules";
import { fetchComplaintPublicStatus } from "@/lib/data/complaints";

export const dynamic = "force-dynamic";

// Shows the status of a case by its reference only — never its content.
export default async function ComplaintStatusPage({
  searchParams,
}: {
  searchParams: Promise<{ ref?: string | string[] }>;
}) {
  const params = await searchParams;
  const raw = Array.isArray(params.ref) ? params.ref[0] : params.ref;
  const ref = normalizePublicRef(raw);
  let status: ComplaintStatus | null = null;
  let failed = false;
  if (ref) {
    try {
      status = await fetchComplaintPublicStatus(ref);
    } catch {
      failed = true;
    }
  }

  return (
    <div dir="rtl" className="mx-auto w-full max-w-md space-y-6">
      <header className="flex items-center gap-3">
        <span data-brand-logo>
          <GestelitLogo size="sm" />
        </span>
        <span className="font-semibold">גסטליט</span>
      </header>
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold">סטטוס פנייה</h1>
        <p className="text-sm leading-6 text-muted-foreground">
          כותבים את מספר הפנייה שקיבלת בסיום השליחה. מוצג רק הסטטוס, בלי תוכן הפנייה.
        </p>
      </div>
      <form method="get" className="flex gap-2">
        <label htmlFor="ref" className="sr-only">
          מספר פנייה
        </label>
        <Input
          id="ref"
          name="ref"
          dir="ltr"
          autoCapitalize="characters"
          autoComplete="off"
          placeholder="ABCD-2345"
          defaultValue={raw ?? ""}
          className="h-11 text-center font-mono tracking-widest focus-visible:ring-foreground/30"
        />
        <Button type="submit" className="h-11 bg-foreground text-background can-hover:hover:bg-foreground/90">
          בדיקה
        </Button>
      </form>

      {raw && !ref && (
        <p role="alert" className="rounded-md border p-3 text-sm">
          מספר הפנייה לא תקין. הוא בנוי משמונה תווים, למשל ABCD-2345.
        </p>
      )}
      {failed && (
        <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          לא ניתן לבדוק כרגע. נסו שוב מאוחר יותר.
        </p>
      )}
      {ref && !failed && !status && (
        <p role="status" className="rounded-md border p-3 text-sm">
          לא נמצאה פנייה עם המספר הזה. בדקו שהמספר הועתק נכון.
        </p>
      )}
      {ref && status && (
        <section role="status" className="space-y-2 rounded-lg border bg-card p-5">
          <p className="text-sm text-muted-foreground">
            פנייה <span dir="ltr" className="font-mono">{ref}</span>
          </p>
          <p className="flex items-center gap-2 text-lg font-semibold">
            <span className={`h-2.5 w-2.5 rounded-full ${complaintStatusDot[status]}`} aria-hidden="true" />
            {complaintStatusLabels[status]}
          </p>
          <p className="text-sm leading-6 text-muted-foreground">{complaintPublicStatusText[status]}</p>
        </section>
      )}

      <Link href="/complaints" className="block text-center text-sm underline underline-offset-4">
        שליחת פנייה חדשה
      </Link>
    </div>
  );
}
