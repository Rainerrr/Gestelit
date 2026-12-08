/**
 * Phone numbers are stored as E.164 (+972501234567). Meta sends the sender as digits only
 * (972501234567). Israeli local input (050-123-4567) is accepted in /account.
 */
const E164 = /^\+[1-9][0-9]{7,14}$/;

export function normalizePhoneE164(input: unknown): string | null {
  if (typeof input !== "string" && typeof input !== "number") return null;
  const raw = String(input).trim();
  if (!raw || raw.length > 32) return null;
  if (/[^0-9+\-\s().]/.test(raw)) return null;
  const hasPlus = raw.startsWith("+");
  if (raw.indexOf("+") > 0) return null;
  let digits = raw.replace(/\D/g, "");
  if (!digits) return null;
  if (!hasPlus) {
    if (digits.startsWith("00")) digits = digits.slice(2);
    // Israeli local mobile/landline: 0 + 8-9 digits.
    else if (/^0[2-9][0-9]{7,8}$/.test(digits)) digits = `972${digits.slice(1)}`;
  }
  // "+972 050..." — drop the trunk zero after the country code.
  if (digits.startsWith("9720")) digits = `972${digits.slice(4)}`;
  const e164 = `+${digits}`;
  return E164.test(e164) ? e164 : null;
}

/** For logs and the UI: never print a full number. */
export function maskPhone(phone: string | null | undefined) {
  const digits = String(phone ?? "").replace(/\D/g, "");
  if (digits.length < 4) return "…";
  return `…${digits.slice(-4)}`;
}

/** Meta's "to" field takes digits only. */
export function graphRecipient(phoneE164: string) {
  return phoneE164.replace(/\D/g, "");
}
