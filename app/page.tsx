import Link from "next/link";
import { redirect } from "next/navigation";
import { PrintEntry } from "@/components/brand/print-entry";
import { NavGlyph } from "@/components/kit/shell/print-navigation";
import { ThemeToggle } from "@/components/theme/theme-toggle";
import { ArrowLeft } from "lucide-react";
import { getPortalSessionUser } from "@/lib/auth/portal-session";
import { landingForRole } from "@/lib/auth/portal-policy";
import {
  DEFAULT_LANGUAGE,
  getTranslation,
  type TranslationKey,
} from "@/lib/i18n/translations";

const lang = DEFAULT_LANGUAGE;
const t = (key: TranslationKey) => getTranslation(key, lang);

export const dynamic = "force-dynamic";

/**
 * `/` (admin spec §5.26): a signed-in portal user is redirected server-side to their landing; the gate stays only
 * for floor workers without a session. No fake "סטטוס מערכת" pills.
 */
export default async function Home() {
  const user = await getPortalSessionUser().catch(() => null);
  if (user) redirect(landingForRole(user.portal_role));
  return (
    <main dir="rtl">
      <PrintEntry tools={<ThemeToggle />}>
        <h1 className="mb-8">כניסה לגסטליט</h1>
        <Link href="/login" className="entry-option">
          <NavGlyph name="production" className="entry-kind" />
          <span><b>{t("home.cta.login")}</b><small>מספר עובד, בחירת עמדה והמשך עבודה</small></span>
          <ArrowLeft aria-hidden />
        </Link>
        <Link href="/sign-in" className="entry-option">
          <NavGlyph name="sales" className="entry-kind" />
          <span><b>כניסה למערכת</b><small>מכירות, רכש וניהול עם אימייל וסיסמה</small></span>
          <ArrowLeft aria-hidden />
        </Link>
      </PrintEntry>
    </main>
  );
}
