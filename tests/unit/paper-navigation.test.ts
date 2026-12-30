import { expect, it, vi } from "vitest";
import { activeNavKey, configAllows, navItemsForRole } from "@/lib/nav/app-nav";
import ImportsPage from "@/app/purchasing/imports/page";

vi.mock("next/navigation", () => ({
  redirect: (href: string) => {
    throw Error(href);
  },
}));

it("consolidates paper and imports in both menus without extending visibility", () => {
  for (const role of ["admin", "purchasing", "sales"] as const) {
    const visible = navItemsForRole(role).filter((x) => x.key === "imports" || x.key === "paper");
    expect(visible.map((x) => x.key)).toEqual(role === "sales" ? [] : ["paper"]);
    for (const path of [
      "/purchasing/paper",
      "/purchasing/imports",
      "/purchasing/imports/new",
      "/purchasing/imports/123",
    ]) {
      expect(activeNavKey(path)).toBe("paper");
      expect(configAllows(role, path)).toBe(role !== "sales");
    }
  }
});
it("routes legacy imports bookmarks and preserves manual file filters", async () => {
  await expect(ImportsPage({ searchParams: Promise.resolve({}) })).rejects.toThrow("/purchasing/paper?view=orders");
  await expect(ImportsPage({ searchParams: Promise.resolve({ q: "ABC", state: "estimated" }) })).rejects.toThrow(
    "/purchasing/paper?q=ABC&state=estimated&view=costs",
  );
});
