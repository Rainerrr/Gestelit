"use client";

import { useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { Camera, Check, Copy, EyeOff, UserRound, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { GestelitLogo } from "@/components/brand/gestelit-logo";
import { cn } from "@/lib/utils";
import {
  COMPLAINT_CATEGORIES,
  COMPLAINT_DESCRIPTION_MAX,
  complaintCategoryLabels,
  validateComplaintSubmission,
  type ComplaintFieldErrors,
} from "@/lib/complaints/rules";
import { reencodeComplaintPhoto } from "@/lib/complaints/client-image";

type Mode = "anonymous" | "named";

const fieldClass = "focus-visible:ring-foreground/30";
const selectClass =
  "h-11 w-full rounded-md border border-input bg-background px-3 text-base focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-foreground/30";
const primaryButton =
  "h-12 w-full bg-foreground text-base text-background can-hover:hover:bg-foreground/90";

const serverErrorMessage = (code: string | undefined) => {
  switch (code) {
    case "RATE_LIMITED":
      return "נשלחו הרבה פניות מהמכשיר הזה. נסו שוב בעוד כמה דקות.";
    case "FILE_TOO_LARGE":
      return "התמונה גדולה מדי. נסו תמונה אחרת או שלחו בלי תמונה.";
    case "INVALID_FILE_TYPE":
      return "לא ניתן לצרף את הקובץ הזה. אפשר לצרף תמונה בלבד.";
    default:
      return "השליחה לא הצליחה. בדקו את החיבור ונסו שוב.";
  }
};

const ModeOption = ({
  selected,
  onSelect,
  icon: Icon,
  title,
  description,
}: {
  selected: boolean;
  onSelect: () => void;
  icon: typeof EyeOff;
  title: string;
  description: string;
}) => (
  <button
    type="button"
    role="radio"
    aria-checked={selected}
    onClick={onSelect}
    className={cn(
      "flex w-full items-start gap-3 rounded-lg border p-4 text-right transition-colors",
      selected
        ? "border-foreground bg-muted ring-1 ring-foreground"
        : "border-input bg-background can-hover:hover:bg-muted/60",
    )}
  >
    <span
      className={cn(
        "mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border",
        selected ? "border-foreground bg-foreground text-background" : "border-muted-foreground/50",
      )}
      aria-hidden="true"
    >
      {selected && <Check className="h-3.5 w-3.5" />}
    </span>
    <span className="min-w-0">
      <span className="flex items-center gap-2 font-semibold">
        <Icon className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        {title}
      </span>
      <span className="mt-1 block text-sm leading-5 text-muted-foreground">{description}</span>
    </span>
  </button>
);

const FieldError = ({ id, message }: { id: string; message?: string }) =>
  message ? (
    <p id={id} className="mt-1.5 text-sm text-red-700">
      {message}
    </p>
  ) : null;

export default function ComplaintsPage() {
  const [mode, setMode] = useState<Mode>("anonymous");
  const [category, setCategory] = useState("");
  const [description, setDescription] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [workerCode, setWorkerCode] = useState("");
  const [photo, setPhoto] = useState<File | null>(null);
  const [errors, setErrors] = useState<ComplaintFieldErrors>({});
  const [formError, setFormError] = useState("");
  const [sending, setSending] = useState(false);
  const [publicRef, setPublicRef] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const handleModeChange = (next: Mode) => {
    setMode(next);
    if (next === "anonymous") {
      // Identity typed earlier must not be kept or sent.
      setName("");
      setPhone("");
      setWorkerCode("");
    }
    setErrors({});
  };

  const handleReset = () => {
    setMode("anonymous");
    setCategory("");
    setDescription("");
    setName("");
    setPhone("");
    setWorkerCode("");
    setPhoto(null);
    setErrors({});
    setFormError("");
    setPublicRef(null);
    setCopied(false);
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setFormError("");
    const payload =
      mode === "anonymous"
        ? { category, description, mode }
        : { category, description, mode, name, phone, workerCode };
    const checked = validateComplaintSubmission(payload);
    if (!checked.ok) {
      setErrors(checked.errors);
      return;
    }
    setErrors({});
    setSending(true);
    try {
      const body = new FormData();
      Object.entries(payload).forEach(([key, value]) => body.append(key, value));
      if (photo) {
        let upload: Blob = photo;
        try {
          upload = await reencodeComplaintPhoto(photo);
        } catch {
          if (!["image/jpeg", "image/png"].includes(photo.type)) {
            setFormError("לא ניתן לקרוא את התמונה. נסו תמונה אחרת או שלחו בלי תמונה.");
            return;
          }
        }
        body.append("photo", upload, "photo.jpg");
      }
      const response = await fetch("/api/complaints", { method: "POST", body });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        if (data?.fields) setErrors(data.fields);
        setFormError(data?.fields ? "יש לתקן את השדות המסומנים." : serverErrorMessage(data?.error));
        return;
      }
      setPublicRef(data.publicRef);
    } catch {
      setFormError(serverErrorMessage(undefined));
    } finally {
      setSending(false);
    }
  };

  const handleCopy = async () => {
    if (!publicRef) return;
    try {
      await navigator.clipboard.writeText(publicRef);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  if (publicRef) {
    return (
      <div dir="rtl" className="mx-auto w-full max-w-md space-y-6">
        <header className="flex items-center gap-3">
          <span data-brand-logo>
            <GestelitLogo size="sm" />
          </span>
          <span className="font-semibold">גסטליט</span>
        </header>
        <section className="space-y-5 rounded-lg border bg-card p-5" aria-live="polite">
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" aria-hidden="true" />
            <h1 className="text-xl font-semibold">הפנייה נשלחה</h1>
          </div>
          <p className="text-sm leading-6 text-muted-foreground">
            {mode === "anonymous"
              ? "הפנייה נשמרה בלי פרטים מזהים. כדי לבדוק מה קורה איתה, שמרו את מספר הפנייה."
              : "הפנייה נשמרה. הגורם המטפל יחזור אליך בטלפון שמסרת. אפשר גם לבדוק את הסטטוס עם מספר הפנייה."}
          </p>
          <div className="rounded-md border bg-muted/50 p-4 text-center">
            <p className="text-sm text-muted-foreground">מספר פנייה</p>
            <p dir="ltr" className="mt-1 font-mono text-3xl font-semibold tracking-widest">
              {publicRef}
            </p>
          </div>
          <div className="grid gap-3">
            <Button type="button" variant="outline" className="h-11" onClick={handleCopy}>
              <Copy className="h-4 w-4" aria-hidden="true" />
              {copied ? "המספר הועתק" : "העתקת המספר"}
            </Button>
            <Button asChild variant="outline" className="h-11">
              <Link href={`/complaints/status?ref=${encodeURIComponent(publicRef)}`}>בדיקת סטטוס</Link>
            </Button>
            <Button type="button" variant="ghost" className="h-11" onClick={handleReset}>
              שליחת פנייה נוספת
            </Button>
          </div>
        </section>
      </div>
    );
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
        <h1 className="text-2xl font-semibold">תלונת עובד</h1>
        <p className="text-sm leading-6 text-muted-foreground">
          הפנייה מגיעה רק להנהלה. בוחרים אם לפנות בעילום שם או בשם, כותבים מה קרה ושולחים.
        </p>
      </div>

      <form onSubmit={handleSubmit} noValidate className="space-y-6">
        <fieldset className="space-y-3">
          <legend className="mb-3 font-semibold">איך לשלוח את הפנייה?</legend>
          <div role="radiogroup" aria-label="אופן הפנייה" className="grid gap-3">
            <ModeOption
              selected={mode === "anonymous"}
              onSelect={() => handleModeChange("anonymous")}
              icon={EyeOff}
              title="אנונימי"
              description="בלי שם, בלי טלפון ובלי מספר עובד. לא נוכל לחזור אליך."
            />
            <ModeOption
              selected={mode === "named"}
              onSelect={() => handleModeChange("named")}
              icon={UserRound}
              title="בשמי"
              description="משאירים שם וטלפון כדי שנוכל לחזור אליך."
            />
          </div>
          {mode === "anonymous" ? (
            <p className="rounded-md border border-dashed p-3 text-sm leading-6 text-muted-foreground">
              הפנייה תישמר בלי שם, טלפון או מספר עובד.
            </p>
          ) : (
            <div className="space-y-4 rounded-md border p-4">
              <div>
                <label htmlFor="c-name" className="text-sm font-medium">
                  שם מלא
                </label>
                <Input
                  id="c-name"
                  className={cn("mt-1.5", fieldClass)}
                  autoComplete="name"
                  maxLength={120}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  aria-invalid={!!errors.name}
                  aria-describedby={errors.name ? "c-name-error" : undefined}
                />
                <FieldError id="c-name-error" message={errors.name} />
              </div>
              <div>
                <label htmlFor="c-phone" className="text-sm font-medium">
                  טלפון
                </label>
                <Input
                  id="c-phone"
                  className={cn("mt-1.5 text-right", fieldClass)}
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  dir="ltr"
                  maxLength={20}
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  aria-invalid={!!errors.phone}
                  aria-describedby={errors.phone ? "c-phone-error" : undefined}
                />
                <FieldError id="c-phone-error" message={errors.phone} />
              </div>
              <div>
                <label htmlFor="c-worker" className="text-sm font-medium">
                  מספר עובד <span className="font-normal text-muted-foreground">(לא חובה)</span>
                </label>
                <Input
                  id="c-worker"
                  className={cn("mt-1.5 text-right", fieldClass)}
                  inputMode="numeric"
                  dir="ltr"
                  maxLength={40}
                  value={workerCode}
                  onChange={(e) => setWorkerCode(e.target.value)}
                  aria-invalid={!!errors.workerCode}
                  aria-describedby={errors.workerCode ? "c-worker-error" : undefined}
                />
                <FieldError id="c-worker-error" message={errors.workerCode} />
              </div>
            </div>
          )}
        </fieldset>

        <div>
          <label htmlFor="c-category" className="font-semibold">
            נושא
          </label>
          <select
            id="c-category"
            className={cn("mt-2", selectClass)}
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            aria-invalid={!!errors.category}
            aria-describedby={errors.category ? "c-category-error" : undefined}
          >
            <option value="">בחירת נושא</option>
            {COMPLAINT_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {complaintCategoryLabels[c]}
              </option>
            ))}
          </select>
          <FieldError id="c-category-error" message={errors.category} />
        </div>

        <div>
          <label htmlFor="c-description" className="font-semibold">
            מה קרה?
          </label>
          <Textarea
            id="c-description"
            className={cn("mt-2 min-h-[140px]", fieldClass)}
            maxLength={COMPLAINT_DESCRIPTION_MAX}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="מה קרה, איפה ומתי"
            aria-invalid={!!errors.description}
            aria-describedby={errors.description ? "c-description-error" : "c-description-count"}
          />
          <div className="mt-1.5 flex justify-between gap-3">
            <FieldError id="c-description-error" message={errors.description} />
            <p id="c-description-count" className="ms-auto text-xs text-muted-foreground">
              {description.length}/{COMPLAINT_DESCRIPTION_MAX}
            </p>
          </div>
        </div>

        <div>
          <p className="font-semibold">
            תמונה <span className="text-sm font-normal text-muted-foreground">(לא חובה)</span>
          </p>
          <input
            ref={fileInput}
            id="c-photo"
            type="file"
            accept="image/*"
            className="sr-only"
            onChange={(e) => setPhoto(e.target.files?.[0] ?? null)}
          />
          {photo ? (
            <div className="mt-2 flex items-center justify-between gap-3 rounded-md border p-3 text-sm">
              <span className="truncate">תמונה מצורפת</span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setPhoto(null);
                  if (fileInput.current) fileInput.current.value = "";
                }}
              >
                <X className="h-4 w-4" aria-hidden="true" />
                הסרה
              </Button>
            </div>
          ) : (
            <Button
              type="button"
              variant="outline"
              className="mt-2 h-11 w-full"
              onClick={() => fileInput.current?.click()}
            >
              <Camera className="h-4 w-4" aria-hidden="true" />
              צירוף תמונה
            </Button>
          )}
          <p className="mt-1.5 text-xs text-muted-foreground">
            פרטי המכשיר והמיקום נמחקים מהתמונה לפני השמירה.
          </p>
        </div>

        {formError && (
          <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">
            {formError}
          </p>
        )}

        <Button type="submit" className={primaryButton} disabled={sending}>
          {sending ? "שולחים…" : mode === "anonymous" ? "שליחה אנונימית" : "שליחה בשמי"}
        </Button>
        <p className="text-center text-sm text-muted-foreground">
          כבר שלחת פנייה?{" "}
          <Link href="/complaints/status" className="underline underline-offset-4">
            בדיקת סטטוס
          </Link>
        </p>
      </form>
    </div>
  );
}
