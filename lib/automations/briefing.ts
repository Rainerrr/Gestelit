import { z } from "zod";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sectionKeys, topicKeys } from "./content";

export const sectionsSchema = z
  .array(z.enum(sectionKeys))
  .min(1)
  .max(sectionKeys.length)
  .refine((keys) => new Set(keys).size === keys.length);
export const topicsSchema = z
  .array(z.enum(topicKeys))
  .min(1)
  .max(topicKeys.length)
  .refine((keys) => new Set(keys).size === keys.length);
const logoId = "gestelit-logo";
export function inlineLogo() {
  return {
    filename: "gestelit-logo.png",
    content_id: logoId,
    content: readFileSync(
      join(process.cwd(), "public", "brand", "gestelit-logo.png"),
      "base64",
    ),
  };
}
import { addDays } from "@/lib/sales/dates";

export const actorSchema = z.object({
  id: z.string().uuid(),
  role: z.enum(["sales", "admin", "purchasing"]),
  email: z.string(),
  full_name: z.string(),
});
const taskSchema = z.object({
  due: z.iso.date(),
  title: z.string(),
  action: z.string(),
  path: z.enum(["/sales", "/admin/jobs", "/purchasing"]),
});
export const briefingSchema = z.object({
  actor: actorSchema,
  day: z.iso.date(),
  sections: sectionsSchema.optional(),
  metrics: z.array(z.object({ label: z.string(), value: z.number() })),
  tasks: z.array(taskSchema),
  highlights: z.array(z.string()).optional(),
});
export type Briefing = z.infer<typeof briefingSchema>;
const areas = {
  "/sales": "מכירות",
  "/admin/jobs": "ייצור",
  "/purchasing": "רכש",
};
const roles = { admin: "הנהלה", sales: "המכירות שלי", purchasing: "רכש" };
const date = (s: string) => s.split("-").reverse().join(".");
const escape = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
const clean = (value: string) =>
  value
    .replace(/[\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 150);

export function renderBriefing(
  data: Briefing,
  base: string,
  mode: "preview" | "email" = "preview",
) {
  const logo =
    mode === "email"
      ? "cid:" + logoId
      : "data:image/png;base64," + inlineLogo().content;
  const sections = data.sections ?? sectionKeys;
  const showTasks = sections.includes("tasks"),
    showStats = sections.includes("metrics"),
    showDetails = sections.includes("highlights");
  const origin = new URL(base).origin;
  const { actor, day, metrics } = data;
  const tasks = (showTasks ? [...data.tasks] : [])
    .sort((a, b) => a.due.localeCompare(b.due))
    .slice(0, 5);
  const title = roles[actor.role];
  const subject = "סיכום יומי · " + title + " · " + date(day);
  const yesterday = "מה נעשה אתמול · " + date(addDays(day, -1));
  const greeting = "שלום " + clean(actor.full_name);
  const empty = "אין כרגע משימות דחופות בדוח הזה.";
  const lines = [greeting, subject];
  if (showTasks) lines.push("מה דחוף היום");
  const actions = tasks
    .map((t, i) => {
      const due = t.due < day ? "באיחור מ־" + date(t.due) : "היום";
      const label = clean(t.title),
        action = clean(t.action);
      lines.push(
        i +
          1 +
          ". " +
          label +
          " · " +
          due +
          " · " +
          action +
          " " +
          origin +
          t.path,
      );
      return `<tr><td style="padding:14px 0;border-bottom:1px solid #e9e5ef;font-size:15px;line-height:1.6">
   <span style="color:${t.due < day ? "#ad3d1c" : "#655779"};font-size:13px">${areas[t.path]} &nbsp;·&nbsp; ${due}</span>
   <div style="font-size:18px;font-weight:bold"><bdi>${escape(label)}</bdi></div>
   <a style="color:#7035ab;text-decoration:underline" href="${origin + t.path}">${escape(action)} ←</a></td></tr>`;
    })
    .join("");
  if (showTasks && !tasks.length) lines.push(empty);
  if (showStats || showDetails) lines.push(yesterday);
  const stats = (showStats ? metrics : [])
    .map((m) => {
      const count = m.value.toLocaleString("he-IL");
      lines.push(m.label + " " + count);
      return `<tr><td style="padding:8px 0;font-size:15px">${escape(m.label)}</td><td align="left" dir="ltr" style="font-size:19px;font-weight:bold">${count}</td></tr>`;
    })
    .join("");
  const details = data.highlights?.length
    ? data.highlights
    : ["אין פעילות מפורטת להצגה מאתמול."];
  const highlights = (showDetails ? details : [])
    .map((item) => {
      const line = clean(item);
      lines.push(line);
      return `<div style="padding:5px 0;color:#564b66;font-size:14px"><bdi>${escape(line)}</bdi></div>`;
    })
    .join("");
  const manage = origin + "/account/automations";
  lines.push("בחירת התוכן, שינוי השעה או הפסקת השליחה " + manage);
  const html = `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${subject}</title></head>
 <body dir="rtl" style="margin:0;background:#f2eff7;color:#241835;font:16px Arial,sans-serif;text-align:right">
 <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:12px 6px">
 <table role="presentation" width="100%" dir="rtl" cellpadding="0" cellspacing="0" style="max-width:570px;background:#fff;text-align:right;border-radius:16px;overflow:hidden;overflow-wrap:anywhere">
 <tr><td bgcolor="#522484" style="padding:22px 24px;background:linear-gradient(115deg,#8645bd,#36155e);color:white">
 <table role="presentation" width="100%" cellpadding="0" cellspacing="0" dir="rtl"><tr><td align="right">
 <div style="font-size:14px;color:#eee2ff"><strong dir="ltr">Gestelit</strong> / ${title} <span style="white-space:nowrap">· <bdi dir="ltr">${date(day)}</bdi></span></div>
 <h1 style="font-size:25px;margin:10px 0 0">${escape(greeting)}</h1></td>
 <td width="68" align="left" valign="middle"><img width="58" height="58" style="display:block;border-radius:10px;border:1px solid #b987d9" src="${logo}" alt="גסטליט"></td></tr></table></td></tr>
 <tr><td style="padding:22px 24px">${
   showTasks
     ? `<h2 style="font-size:20px;margin:0">מה דחוף היום</h2>
 <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${actions || "<tr><td style='padding:14px 0'>" + empty + "</td></tr>"}</table>`
     : ""
 }
 ${
   showStats || showDetails
     ? `<h2 style="font-size:18px;margin:${showTasks ? 25 : 0}px 0 10px">${yesterday}</h2>
 <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${stats}</table>${highlights}`
     : ""
 }</td></tr>
 <tr><td bgcolor="#f9f7fc" style="padding:17px 24px;font-size:13px;line-height:1.7;color:#655779">לפי הנתונים במערכת בזמן הפקת הדוח · שעון ישראל<br>
 <a href="${manage}" style="color:#653393">בחירת התוכן, שינוי השעה או הפסקת השליחה</a></td></tr></table></td></tr></table></body></html>`;
  return { html, text: lines.join("\n"), subject };
}
