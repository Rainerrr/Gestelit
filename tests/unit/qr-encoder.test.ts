import { describe, expect, it } from "vitest";
import { chooseQrVersion, encodeQr, qrToSvgPath } from "@/lib/qr/qr-encoder";
import fixtures from "./fixtures/qr-reference.json";

// Reference matrices were produced by the Python "qrcode" library (byte mode,
// fixed version and mask), so these tests compare against an independent encoder.
type Fixture = {
  text: string;
  ecl: "L" | "M" | "Q" | "H";
  version: number;
  mask: number;
  rows: string[];
};

describe("QR encoder", () => {
  it.each(fixtures as Fixture[])(
    "matches the reference for v$version-$ecl mask $mask",
    ({ text, ecl, version, mask, rows }) => {
      const qr = encodeQr(text, { errorCorrection: ecl, version, mask });
      const actual = qr.modules.map((row) =>
        row.map((dark) => (dark ? "1" : "0")).join(""),
      );
      expect(qr.size).toBe(rows.length);
      expect(actual).toEqual(rows);
    },
  );

  it("chooses the smallest version that fits", () => {
    expect(chooseQrVersion(14, "M")).toBe(1);
    expect(chooseQrVersion(15, "M")).toBe(2);
    expect(encodeQr("https://gestelit.onrender.com/complaints").version).toBe(3);
  });

  it("picks a valid mask automatically and renders an SVG path", () => {
    const qr = encodeQr("https://gestelit.onrender.com/complaints", {
      errorCorrection: "Q",
    });
    expect(qr.mask).toBeGreaterThanOrEqual(0);
    expect(qr.mask).toBeLessThanOrEqual(7);
    // Auto mask equals the fixed-mask encoding with the same mask.
    const fixed = encodeQr("https://gestelit.onrender.com/complaints", {
      errorCorrection: "Q",
      version: qr.version,
      mask: qr.mask,
    });
    expect(qr.modules).toEqual(fixed.modules);
    const path = qrToSvgPath(qr);
    expect(path.startsWith("M4 4h1v1h-1z")).toBe(true); // finder corner
  });

  it("rejects data that does not fit", () => {
    expect(() => encodeQr("x".repeat(3000), { errorCorrection: "H" })).toThrow(
      "QR_DATA_TOO_LONG",
    );
  });
});
