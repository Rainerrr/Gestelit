// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { setFallbackDocumentTitle } from "@/components/kit/page/page-header";

afterEach(() => {
  setFallbackDocumentTitle(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("restores a normalized page title without repeating a title mutation", () => {
  let onMutation: () => void = () => {};
  const takeRecords = vi.fn(() => []);
  vi.stubGlobal("MutationObserver", class {
    constructor(callback: () => void) { onMutation = callback; }
    observe() {}
    takeRecords = takeRecords;
  });
  const writeTitle = vi.spyOn(Document.prototype, "title", "set");
  const expected = "לקוח לדוגמה · Gestelit";

  setFallbackDocumentTitle("לקוח  לדוגמה\t  · Gestelit");
  expect(document.title).toBe(expected);

  document.title = "Gestelit";
  onMutation();
  onMutation();

  expect(document.title).toBe(expected);
  expect(writeTitle.mock.calls).toEqual([[expected], ["Gestelit"], [expected]]);
  expect(takeRecords).toHaveBeenCalledTimes(2);
});
