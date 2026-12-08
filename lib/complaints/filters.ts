import {
  isComplaintCategory,
  isComplaintStatus,
  type ComplaintCategory,
  type ComplaintStatus,
} from "./rules";

export type ComplaintFilters = {
  status: ComplaintStatus | null;
  category: ComplaintCategory | null;
  /** Inclusive start (ISO, Israel midnight). */
  fromIso: string | null;
  /** Exclusive end (ISO, Israel midnight of the day after "to"). */
  toIso: string | null;
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;

const jerusalemOffsetMinutes = (instant: Date) => {
  const part = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Jerusalem",
    timeZoneName: "shortOffset",
  })
    .formatToParts(instant)
    .find((p) => p.type === "timeZoneName")?.value;
  const match = part?.match(/GMT([+-])(\d{1,2})(?::(\d{2}))?/);
  if (!match) return 0;
  const minutes = Number(match[2]) * 60 + Number(match[3] ?? 0);
  return match[1] === "-" ? -minutes : minutes;
};

/** Midnight at the start of a YYYY-MM-DD day in Israel, as an ISO instant. */
export const jerusalemDayStartIso = (day: string, addDays = 0) => {
  const base = new Date(`${day}T00:00:00Z`);
  base.setUTCDate(base.getUTCDate() + addDays);
  const offset = jerusalemOffsetMinutes(new Date(base.getTime() + 12 * 3600 * 1000));
  return new Date(base.getTime() - offset * 60 * 1000).toISOString();
};

export const parseComplaintFilters = (params: URLSearchParams): ComplaintFilters => {
  const status = params.get("status");
  const category = params.get("category");
  const from = params.get("from");
  const to = params.get("to");
  return {
    status: isComplaintStatus(status) ? status : null,
    category: isComplaintCategory(category) ? category : null,
    fromIso: from && DAY.test(from) ? jerusalemDayStartIso(from) : null,
    toIso: to && DAY.test(to) ? jerusalemDayStartIso(to, 1) : null,
  };
};
