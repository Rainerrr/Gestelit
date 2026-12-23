"use client";

import { useState } from "react";
import { ArrowLeft } from "lucide-react";
import { useAssistantDock } from "@/components/ai/assistant-dock";
import { StageSelector } from "@/components/ai/viz/stage-selector";
import { PressMark } from "@/components/kit/press-icons";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import type { AdminDashboard } from "@/lib/dashboard/types";
import { int, date } from "@/lib/format/display";

/** The drill-down filters by label. Combine codes with the same visible stage name. */
export function lateByStage(orders: AdminDashboard["orders"]) {
  const counts = new Map<string, number>();
  for (const { label, late } of orders.stages) {
    if (late > 0) counts.set(label, (counts.get(label) ?? 0) + late);
  }
  return Array.from(counts, ([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count);
}

/** Selection is local. Never silently widen a lost selection to all records on a refresh. */
export function LateStages({ data, initialStage }: { data: AdminDashboard; initialStage?: string }) {
  const dock = useAssistantDock();
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState("");
  const stages = lateByStage(data.orders);
  const focus = stages.find(stage => stage.label === initialStage);
  const selected = stages.find(stage => stage.label === choice);
  const missing = Boolean(choice && !selected);
  const total = selected?.count ?? data.orders.late;
  const filter = selected ? "בשלב " + selected.label : "בכל השלבים";
  const partial = stages.reduce((sum, row) => sum + row.count, 0) !== data.orders.late;
  const ask = () => {
    if (missing) return;
    setOpen(false);
    dock.ask({
      label: "הזמנות בינה באיחור · " + filter,
      prompt: "הצג טבלה של הזמנות בינה פתוחות באיחור " + filter + " לפי מועד אספקה מהישן לחדש. כלול מספר פק״ע, לקוח, שלב ומועד אספקה. השתמש רק ברשומות עם תאריך אספקה שחלף, ללא עבודות סגורות, והצג את מקור הנתונים.",
    });
  };
  return (
    <Dialog open={open} onOpenChange={value => { if (value) setChoice(initialStage || stages[0]?.label || ""); setOpen(value); }}>
      <DialogTrigger asChild>
        <button type="button" className="open-delays">
          {focus ? <span>בדיקת איחורים · <bdi>{focus.label}</bdi></span> : "איחורים לפי שלב"}<ArrowLeft aria-hidden /></button>
      </DialogTrigger>
      <DialogContent dir="rtl" className="sm:max-w-lg delay-sheet" onCloseAutoFocus={event => { if (dock.isOpen) event.preventDefault(); }}>
        <DialogHeader className="max-sm:pr-0 max-sm:pl-10">
          <DialogTitle>הזמנות באיחור לפי שלב</DialogTitle>
          <DialogDescription>הזמנות פתוחות בבינה · {date(data.today)}</DialogDescription>
        </DialogHeader>
        <button type="button" className="delay-all" aria-pressed={!choice} onClick={() => setChoice("")}>
          <span>כל השלבים</span><strong>{int(data.orders.late)}</strong>
        </button>
        <StageSelector points={stages} value={choice} onChange={setChoice} />
        {partial ? <p className="text-sm text-due">סכום האיחורים בשלבים שונה מהסך בבינה.</p> : null}
        <DialogFooter className="delay-footer">
          <p role="status">{missing ? "השלב שנבחר כבר לא מופיע. בחרו שלב אחר." : "בלחיצה על הכפתור העוזר יבדוק את ההזמנות בבינה."}</p>
          <button type="button" onClick={ask} disabled={missing}>
            <PressMark className="size-5 shrink-0" />
            {missing ? "נדרשת בחירה" : <span>{selected ? selected.label + " · " : ""}{total === 1 ? "בדיקת הזמנה אחת" : "בדיקת " + int(total) + " הזמנות"}</span>}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
