import { redirect } from "next/navigation";

// Retain links from saved chats, the old sidebar and existing cost-file filters.
export default async function ImportsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = new URLSearchParams();
  for (const [key, val] of Object.entries(await searchParams)) {
    for (const value of Array.isArray(val) ? val : [val]) if (value !== undefined) query.append(key, value);
  }
  if (!["orders", "invoices", "costs"].includes(query.get("view") ?? ""))
    query.set("view", query.has("state") || query.has("q") ? "costs" : "orders");
  redirect("/purchasing/paper?" + query.toString());
}
