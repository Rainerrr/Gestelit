// Removes metadata (EXIF, GPS, camera, XMP, comments) from complaint photos so
// an anonymous filer cannot be identified through the picture file.

export type ComplaintImageType = "image/jpeg" | "image/png";

/** Detects the type from the bytes, never from the browser-supplied type. */
export const sniffComplaintImageType = (
  bytes: Uint8Array,
): ComplaintImageType | null => {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    return "image/jpeg";
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length >= 8 && png.every((b, i) => bytes[i] === b)) return "image/png";
  return null;
};

/**
 * Drops APP1..APP15 (EXIF, XMP, ICC, maker notes) and COM segments before the
 * image data. APP0 (JFIF) and the compressed data are kept as they are.
 */
export const stripJpegMetadata = (bytes: Uint8Array): Uint8Array => {
  if (sniffComplaintImageType(bytes) !== "image/jpeg") throw new Error("INVALID_IMAGE");
  const out: number[] = [0xff, 0xd8];
  let i = 2;
  while (i < bytes.length) {
    if (bytes[i] !== 0xff) throw new Error("INVALID_IMAGE");
    // Fill bytes.
    while (bytes[i] === 0xff && bytes[i + 1] === 0xff) i++;
    const marker = bytes[i + 1];
    if (marker === undefined) throw new Error("INVALID_IMAGE");
    // Standalone markers (no length).
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      out.push(0xff, marker);
      i += 2;
      continue;
    }
    if (marker === 0xd9) {
      out.push(0xff, 0xd9);
      return Uint8Array.from(out);
    }
    if (i + 3 >= bytes.length) throw new Error("INVALID_IMAGE");
    const length = (bytes[i + 2] << 8) | bytes[i + 3];
    if (length < 2 || i + 2 + length > bytes.length) throw new Error("INVALID_IMAGE");
    if (marker === 0xda) {
      // Start of scan: the rest is image data (with restart markers) to the end.
      const result = new Uint8Array(out.length + (bytes.length - i));
      result.set(out, 0);
      result.set(bytes.subarray(i), out.length);
      return result;
    }
    const drop = (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe;
    if (!drop) for (let k = i; k < i + 2 + length; k++) out.push(bytes[k]);
    i += 2 + length;
  }
  throw new Error("INVALID_IMAGE");
};

const PNG_DROP_CHUNKS = new Set(["tEXt", "zTXt", "iTXt", "eXIf", "tIME"]);

/** Drops text, EXIF and time chunks; keeps every chunk needed to draw the image. */
export const stripPngMetadata = (bytes: Uint8Array): Uint8Array => {
  if (sniffComplaintImageType(bytes) !== "image/png") throw new Error("INVALID_IMAGE");
  const parts: Uint8Array[] = [bytes.subarray(0, 8)];
  let i = 8;
  let sawEnd = false;
  while (i + 12 <= bytes.length) {
    const length =
      ((bytes[i] << 24) | (bytes[i + 1] << 16) | (bytes[i + 2] << 8) | bytes[i + 3]) >>> 0;
    const type = String.fromCharCode(bytes[i + 4], bytes[i + 5], bytes[i + 6], bytes[i + 7]);
    const end = i + 12 + length;
    if (end > bytes.length) throw new Error("INVALID_IMAGE");
    if (!PNG_DROP_CHUNKS.has(type)) parts.push(bytes.subarray(i, end));
    i = end;
    if (type === "IEND") {
      sawEnd = true;
      break;
    }
  }
  if (!sawEnd) throw new Error("INVALID_IMAGE");
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const result = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    result.set(p, offset);
    offset += p.length;
  }
  return result;
};

export const COMPLAINT_IMAGE_MAX_BYTES = 5 * 1024 * 1024;

/** Validates and cleans an uploaded photo. Throws INVALID_FILE_TYPE / FILE_TOO_LARGE / INVALID_IMAGE. */
export const prepareComplaintImage = (
  bytes: Uint8Array,
): { bytes: Uint8Array; contentType: ComplaintImageType; extension: "jpg" | "png" } => {
  if (bytes.length > COMPLAINT_IMAGE_MAX_BYTES) throw new Error("FILE_TOO_LARGE");
  const type = sniffComplaintImageType(bytes);
  if (type === "image/jpeg")
    return { bytes: stripJpegMetadata(bytes), contentType: type, extension: "jpg" };
  if (type === "image/png")
    return { bytes: stripPngMetadata(bytes), contentType: type, extension: "png" };
  throw new Error("INVALID_FILE_TYPE");
};
