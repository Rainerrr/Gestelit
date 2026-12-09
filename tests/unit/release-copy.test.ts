import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * G1 / P5: the production screens talk about releasing an existing PKA to the floor, never
 * about planning, a production plan, load, or creating a job ("זה לא מחליף את פלנט").
 */
const ROOT = path.resolve(__dirname, "../..");
const SCREENS = [
  "app/admin/bina",
  "app/admin/jobs",
  "app/admin/workflows",
  "app/admin/manage",
  "app/admin/_components",
  "components/admin",
  "app/(worker)",
  "components/work",
  "components/worker",
  "lib/i18n",
  // Procurement screen (also rendered at /purchasing) and AI drafts the user sees.
  "app/admin/operations",
  "app/purchasing",
  "lib/ai/tools",
];
// AI prompt text that tells the model NOT to present load; not visible copy.
const PROMPT_EXCEPTIONS = new Set(["app/admin/bina/weekly/page.tsx"]);
const BANNED = /תכנון|תוכנית ייצור|תוכנית הייצור|עומס|יצירת עבודה/;

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return walk(full);
    return /\.(ts|tsx)$/.test(name) ? [full] : [];
  });

describe("release wording on production screens", () => {
  it("has no planning, production-plan, load or create-job wording", () => {
    const hits: string[] = [];
    for (const dir of SCREENS) {
      for (const file of walk(path.join(ROOT, dir))) {
        const rel = path.relative(ROOT, file);
        if (PROMPT_EXCEPTIONS.has(rel)) continue;
        readFileSync(file, "utf8").split("\n").forEach((line, index) => {
          if (BANNED.test(line)) hits.push(`${rel}:${index + 1}`);
        });
      }
    }
    expect(hits).toEqual([]);
  });

  it("states that the PKA itself is unchanged in BINA and that every route station sees it", () => {
    const bina = readFileSync(path.join(ROOT, "app/admin/bina/_components/bina-dashboard.tsx"), "utf8");
    expect(bina).toContain("הפק״ע קיימת ב-BINA ואינה משתנה; כאן רק בוחרים מסלול תחנות ומשחררים לעובדים");
    expect(bina).toContain("כל התחנות במסלול יראו את העבודה");
    expect(bina).toContain("שחרור לרצפה – העובדים יראו בתחנות");
    expect(bina).not.toContain("בתחנה הראשונה");
  });
});
