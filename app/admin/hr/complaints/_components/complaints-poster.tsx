"use client";

import Link from "next/link";
import { ArrowRight, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { GestelitLogo } from "@/components/brand/gestelit-logo";
import { QrCode } from "./qr-code";
import { neutralButton } from "./complaint-ui";

const steps = [
  "פותחים את המצלמה בטלפון ומכוונים אל הקוד.",
  "בוחרים: אנונימי או בשמי.",
  "כותבים מה קרה ושולחים. אפשר לצרף תמונה.",
  "שומרים את מספר הפנייה כדי לבדוק את הסטטוס.",
];

export const ComplaintsPoster = ({ url }: { url: string }) => (
  <div dir="rtl" className="min-h-full bg-muted/40 p-4 print:bg-white print:p-0">
    <div className="mx-auto mb-4 flex max-w-[210mm] flex-wrap items-center justify-between gap-3 print:hidden">
      <Button asChild variant="outline" size="sm">
        <Link href="/admin/hr/complaints">
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
          חזרה לתלונות עובדים
        </Link>
      </Button>
      <p className="text-sm text-muted-foreground">
        הקוד מוביל אל{" "}
        <span dir="ltr" className="font-mono">
          {url}
        </span>
      </p>
      <Button size="sm" className={neutralButton} onClick={() => window.print()}>
        <Printer className="h-4 w-4" aria-hidden="true" />
        הדפסה
      </Button>
    </div>

    <article className="mx-auto flex w-full max-w-[210mm] flex-col items-center gap-6 bg-white px-8 py-10 text-center text-black shadow-sm print:h-[270mm] print:w-[190mm] print:max-w-none print:justify-between print:px-0 print:py-4 print:shadow-none">
      <header className="flex items-center gap-3">
        <span data-brand-logo>
          <GestelitLogo size="lg" />
        </span>
        <span className="text-2xl font-semibold">גסטליט</span>
      </header>
      <div className="space-y-3">
        <h1 className="text-4xl font-bold leading-tight sm:text-5xl">יש לך תלונה?</h1>
        <p className="text-2xl font-medium">אפשר לפנות גם בלי שם</p>
        <p className="mx-auto max-w-[150mm] text-lg leading-8 text-neutral-700">
          סורקים את הקוד, ממלאים טופס קצר ושולחים. הפנייה מגיעה רק להנהלה.
        </p>
      </div>
      <QrCode
        value={url}
        title="קוד QR לטופס תלונת עובד"
        className="w-full max-w-[110mm] print:w-[110mm]"
      />
      <ol className="mx-auto w-full max-w-[150mm] space-y-2 text-right text-lg leading-7">
        {steps.map((step, index) => (
          <li key={step} className="flex gap-3">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 border-black text-base font-semibold">
              {index + 1}
            </span>
            <span>{step}</span>
          </li>
        ))}
      </ol>
      <footer className="space-y-1 text-base text-neutral-700">
        <p>בפנייה אנונימית לא נשמרים שם, טלפון או מספר עובד.</p>
        <p dir="ltr" className="font-mono text-sm">
          {url}
        </p>
      </footer>
    </article>
  </div>
);
