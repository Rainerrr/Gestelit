"use client";

import { useState } from "react";
import { useAssistantDock } from "@/components/ai/assistant-dock";
import { PressIcon, PressMark } from "@/components/kit/press-icons";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import type { AdminDashboard } from "@/lib/dashboard/types";
import { int, date } from "@/lib/format/display";

/** Reuse the dashboard snapshot. A row selection never fetches or sends anything. */
export function LateStages({ data }: { data: AdminDashboard }) {
  const dock = useAssistantDock();
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<string | null>(null);
  const stages = data.orders.stages.filter(row => row.late > 0).sort((a,b) => b.late - a.late);
  const selected = stages.find(stage => (stage.code ?? stage.label) === choice);
  const total = selected?.late ?? data.orders.late;
  const filter = selected ? "בשלב " + selected.label : "בכל השלבים";
  const ask = () => {
    setOpen(false);
    dock.ask({
      label: "הזמנות בינה באיחור · " + filter,
      prompt: "הצג טבלה של הזמנות בינה פתוחות באיחור " + filter + " לפי מועד אספקה מהישן לחדש. כלול מספר פק״ע, לקוח, שלב ומועד אספקה. השתמש רק ברשומות עם תאריך אספקה שחלף, ללא עבודות סגורות, והצג את מקור הנתונים.",
    });
  };
  return (
    <Dialog open={open} onOpenChange={value => { if (value) setChoice(null); setOpen(value); }}>
      <DialogTrigger asChild>
        <button type="button" aria-label="איחורים לפי שלב" className="open-delays"><PressIcon name="lateJobs" className="size-5" />איחורים לפי שלב</button>
      </DialogTrigger>
      <DialogContent dir="rtl" className="sm:max-w-lg delay-sheet" onCloseAutoFocus={event => { if (dock.isOpen) event.preventDefault(); }}>
        <DialogHeader>
          <DialogTitle>הזמנות באיחור לפי שלב</DialogTitle>
          <DialogDescription>הזמנות פתוחות בבינה · {date(data.today)}</DialogDescription>
        </DialogHeader>
        <div className="delay-picker">
          <button type="button" aria-pressed={!selected} onClick={() => setChoice(null)}><span>כל השלבים</span><strong>{int(data.orders.late)}</strong></button>
          {stages.map(row => (
            <button key={row.code ?? row.label} type="button" aria-pressed={row === selected} onClick={() => setChoice(row.code ?? row.label)}>
              <span>{row.label}</span>
              <span className="delay-meter" aria-hidden><span style={{width: (row.late / stages[0].late * 100) + "%"}} /></span>
              <strong>{int(row.late)}</strong>
            </button>
          ))}
        </div>
        <p className="my-3 text-sm text-muted-foreground">בחרו שלב. העוזר יבדוק את הרשומות העדכניות בבינה כשתבקשו להציג אותן.</p>
        <button type="button" onClick={ask} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary-fill px-3 py-2 font-medium text-primary-fill-foreground">
          <PressMark className="size-5" />{selected ? selected.label + " · " : ""}{total === 1 ? "הצגת הזמנה אחת" : "הצגת " + int(total) + " הזמנות"}
        </button>
      </DialogContent>
    </Dialog>
  );
}
