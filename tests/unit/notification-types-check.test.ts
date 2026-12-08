import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// The notifications type/action CHECKs are redefined in one place per release (the
// integration union migration). This test fails when the TypeScript unions in lib/types.ts
// and the latest CHECK in supabase/migrations drift apart, so an insert can never fail
// silently on a type the database does not allow.

const root = process.cwd();
const migrationsDir = path.join(root, "supabase", "migrations");

const unionValues = (source: string, typeName: string) => {
  const match = new RegExp(`export type ${typeName} =([^;]+);`).exec(source);
  if (!match) throw new Error(`${typeName} not found`);
  return [...match[1].matchAll(/"([a-z_]+)"/g)].map((m) => m[1]).sort();
};

const latestCheckValues = (constraint: string) => {
  const files = readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort();
  let values: string[] | null = null;
  for (const file of files) {
    const sql = readFileSync(path.join(migrationsDir, file), "utf8");
    const re = new RegExp(`ADD CONSTRAINT ${constraint}\\s+CHECK\\s*\\(([\\s\\S]*?)\\)\\);`, "g");
    for (const match of sql.matchAll(re)) values = [...match[1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]).sort();
  }
  if (!values) throw new Error(`${constraint} not found`);
  return values;
};

describe("notification types match the database CHECK", () => {
  const types = readFileSync(path.join(root, "lib", "types.ts"), "utf8");

  it("notification_type", () => {
    expect(latestCheckValues("notifications_notification_type_check")).toEqual(unionValues(types, "NotificationType"));
  });

  it("action_type", () => {
    expect(latestCheckValues("notifications_action_type_check")).toEqual(unionValues(types, "NotificationActionType"));
  });

  it("includes the types the meeting packages insert", () => {
    const allowed = latestCheckValues("notifications_notification_type_check");
    expect(allowed).toEqual(expect.arrayContaining(["employee_complaint_new", "attendance_deviation"]));
    const actions = latestCheckValues("notifications_action_type_check");
    expect(actions).toEqual(expect.arrayContaining(["view_complaints", "view_attendance"]));
  });
});
