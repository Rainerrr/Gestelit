"use client";

import { useMemo } from "react";
import { encodeQr, qrToSvgPath } from "@/lib/qr/qr-encoder";

/** QR code drawn as one SVG path (in-house encoder, no extra dependency). */
export const QrCode = ({ value, className, title }: { value: string; className?: string; title: string }) => {
  const { path, size } = useMemo(() => {
    const matrix = encodeQr(value, { errorCorrection: "Q" });
    return { path: qrToSvgPath(matrix, 4), size: matrix.size + 8 };
  }, [value]);
  return (
    <svg
      role="img"
      aria-label={title}
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
      className={className}
    >
      <rect width={size} height={size} fill="#ffffff" />
      <path d={path} fill="#000000" />
    </svg>
  );
};
