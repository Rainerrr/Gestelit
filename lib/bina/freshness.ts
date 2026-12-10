// Client-safe: used by the BINA screen header.

/**
 * "עודכן מ-BINA לפני X דק׳" for the BINA screen header. BINA pushes about once an hour,
 * so minutes up to an hour, hours up to two days, then days.
 */
export function formatBinaFreshness(lastSyncedAt: string | null | undefined, now: Date = new Date()): string {
  if (!lastSyncedAt) return "אין עדיין עדכון מ-BINA";
  const at = new Date(lastSyncedAt).getTime();
  if (Number.isNaN(at)) return "אין עדיין עדכון מ-BINA";
  const minutes = Math.max(0, Math.floor((now.getTime() - at) / 60000));
  if (minutes < 1) return "עודכן מ-BINA עכשיו";
  if (minutes < 60) return `עודכן מ-BINA לפני ${minutes} דק׳`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `עודכן מ-BINA לפני ${hours} שע׳`;
  return `עודכן מ-BINA לפני ${Math.floor(hours / 24)} ימים`;
}

/** BINA pushes hourly; past two hours the data is late and the label should say so. */
export function isBinaFreshnessLate(lastSyncedAt: string | null | undefined, now: Date = new Date()): boolean {
  if (!lastSyncedAt) return true;
  const at = new Date(lastSyncedAt).getTime();
  return Number.isNaN(at) || now.getTime() - at > 2 * 60 * 60 * 1000;
}
