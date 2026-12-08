import { canOpenPage, landingForRole, type PortalRole } from "./portal-policy";

const MAX_NEXT_LENGTH = 512;

/**
 * Accept only a same-site relative path such as "/purchasing" or
 * "/sales/customers?id=1". Rejects protocol-relative ("//evil"), backslash
 * tricks ("/\\evil"), schemes, control characters and over-long values.
 * Returns the path with its query (no hash), or null.
 */
export function sanitizeNextPath(raw: string | null | undefined) {
  if (typeof raw !== "string") return null;
  if (!raw || raw.length > MAX_NEXT_LENGTH) return null;
  if (raw[0] !== "/" || raw[1] === "/" || raw.includes("\\")) return null;
  if (/[\u0000-\u001f\u007f]/.test(raw)) return null;
  try {
    const base = "http://same-site.invalid";
    const url = new URL(raw, base);
    if (url.origin !== base) return null;
    if (url.pathname === "/sign-in") return null;
    return `${url.pathname}${url.search}`;
  } catch {
    return null;
  }
}

/** Where to go after login: `next` when that role may open it, else the role's landing page. */
export function resolvePostLoginPath(
  rawNext: string | null | undefined,
  role: PortalRole,
  fallback: string = landingForRole(role),
) {
  const next = sanitizeNextPath(rawNext);
  if (!next) return fallback;
  const pathname = next.split("?")[0];
  return canOpenPage(role, pathname) ? next : fallback;
}

/** "/sign-in?next=<current path>", or plain "/sign-in" when there is nothing to return to. */
export function signInPathFor(pathname: string | null | undefined, search = "") {
  const next = sanitizeNextPath(`${pathname ?? ""}${search ?? ""}`);
  if (!next || next === "/") return "/sign-in";
  return `/sign-in?next=${encodeURIComponent(next)}`;
}
