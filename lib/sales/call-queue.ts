/** A narrow shortcut, shared by the suggested question and its server-side response. */
export const TODAY_CALLS_QUESTION = "לאילו לקוחות צריך לחזור היום?";

export type TodayCalls = {
  date: string;
  rows: {
    ref: string;
    name: string;
    eventAt: string;
    type: string;
    suggestedStep: string | null;
  }[];
};
