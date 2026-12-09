import Link from "next/link";
import { redirect } from "next/navigation";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/theme/theme-toggle";
import { GestelitLogo } from "@/components/brand/gestelit-logo";
import { ArrowLeft, Handshake, IdCard } from "lucide-react";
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
    <main className="min-h-dvh bg-background px-4 py-4 text-right lg:px-8">
      <div className="mx-auto flex min-h-[calc(100dvh-2rem)] w-full max-w-[720px] flex-col gap-8">
        <header className="flex items-center justify-between gap-4 border-b border-border pb-3">
          <div className="flex items-center gap-2.5">
            <GestelitLogo size="sm" />
            <span className="text-[15px] font-semibold text-foreground">Gestelit</span>
          </div>
          <div className="[&_button]:h-11 [&_button]:w-11">
            <ThemeToggle />
          </div>
        </header>

        <section className="flex flex-1 flex-col justify-center gap-4">
          <div>
            <h1 className="text-[22px] font-semibold leading-7 text-foreground">כניסה</h1>
            <p className="mt-1 text-[13px] text-muted-foreground">{t("app.tagline")}</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Button asChild size="lg" className="h-auto min-h-20 w-full justify-between whitespace-normal px-5 py-4 text-right">
              <Link href="/login">
                <span className="flex min-w-0 items-center gap-3">
                  <IdCard className="h-5 w-5 shrink-0" />
                  <span className="min-w-0">
                    <span className="block text-[16px] font-semibold">{t("home.cta.login")}</span>
                    <span className="mt-0.5 block text-[13px] font-normal opacity-80">מספר עובד, בחירת עמדה והמשך עבודה.</span>
                  </span>
                </span>
                <ArrowLeft className="hidden h-5 w-5 sm:block" />
              </Link>
            </Button>
            <Button asChild variant="outline" size="lg" className="h-auto min-h-20 w-full justify-between whitespace-normal px-5 py-4 text-right">
              <Link href="/sign-in">
                <span className="flex min-w-0 items-center gap-3">
                  <Handshake className="h-5 w-5 shrink-0 text-ink-3" />
                  <span className="min-w-0">
                    <span className="block text-[16px] font-semibold">כניסה למערכת</span>
                    <span className="mt-0.5 block text-[13px] font-normal text-muted-foreground">מכירות, רכש וניהול לפי ההרשאות שלכם.</span>
                  </span>
                </span>
                <ArrowLeft className="hidden h-5 w-5 sm:block" />
              </Link>
            </Button>
          </div>
        </section>
      </div>
    </main>
  );
}
