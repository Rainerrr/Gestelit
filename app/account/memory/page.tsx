"use client";

import { useState } from "react";
import { AppPage } from "@/components/kit/page/app-page";
import { PageHeader } from "@/components/kit/page/page-header";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { MemoryList } from "./_components/memory-list";

/**
 * מה העוזר זוכר (admin spec §4.9, §5.24): a flat list of everything ✦ שאלו was asked to remember, grouped
 * עליי · העדפות טבלה · מונחים, each line with its date, [עריכה] and [מחיקה]. The map view, [[links]], backlinks and
 * "דף חדש" are cut; the store (lib/ai/memory) is unchanged. "מחיקת כל הזיכרון" sits in ⋯ behind a confirmation (R2).
 */
export default function AccountMemoryPage() {
  const [confirmWipe, setConfirmWipe] = useState(false);
  const [version, setVersion] = useState(0);
  const [wipeFailed, setWipeFailed] = useState(false);

  const handleWipe = async () => {
    setWipeFailed(false);
    const response = await fetch("/api/account/memory", {
      method: "DELETE",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirm: "wipe" }),
    }).catch(() => null);
    if (!response?.ok) setWipeFailed(true);
    setVersion((value) => value + 1);
  };

  return (
    <AppPage variant="reading" narrow>
      <PageHeader
        title="מה העוזר זוכר"
        back={{ href: "/account", label: "החשבון שלי" }}
        context="מה שביקשתם מהעוזר לזכור: פרטים עליכם, העדפות לטבלאות ומונחים של העסק. רק אתם רואים את זה."
        overflow={[{ label: "מחיקת כל הזיכרון", onSelect: () => setConfirmWipe(true) }]}
        screen={{ screen: "account-memory", title: "מה העוזר זוכר", filters: {}, counts: {} }}
      />
      {wipeFailed ? <p role="alert" className="text-[13px] text-late">לא הצלחנו למחוק את הזיכרון. נסו שוב.</p> : null}
      <div className="rounded-lg border bg-card">
        <MemoryList key={version} />
      </div>
      <AlertDialog open={confirmWipe} onOpenChange={setConfirmWipe}>
        <AlertDialogContent dir="rtl">
          <AlertDialogHeader>
            <AlertDialogTitle>למחוק את כל מה שהעוזר זוכר?</AlertDialogTitle>
            <AlertDialogDescription>כל הפרטים, ההעדפות והמונחים יימחקו. אי אפשר לשחזר.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>ביטול</AlertDialogCancel>
            <AlertDialogAction onClick={() => void handleWipe()}>מחיקת הכל</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AppPage>
  );
}
