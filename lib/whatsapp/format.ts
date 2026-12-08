/**
 * The AI answers in Markdown for the web chat. WhatsApp renders *bold*, _italic_ and plain
 * lines only, so tables become one line per row, headings become bold lines and links show
 * their address. Modelled on Shraga's to_whatsapp (ANEK).
 */
export const WHATSAPP_MAX_TEXT = 3800; // WhatsApp allows 4096 characters per message.

const TABLE_ROW = /^\s*\|.*\|\s*$/;
const TABLE_RULE = /^:?-{2,}:?$/;

export function toWhatsAppText(markdown: string, appUrl?: string): string {
  const out: string[] = [];
  let head: string[] | null = null;
  let rows: string[][] = [];
  const flush = () => {
    for (const row of rows) {
      const [first = "", ...rest] = row;
      const labelled = rest.flatMap((value, index) => {
        if (!value.trim()) return [];
        const label = head?.[index + 1]?.trim();
        return [label ? `${label}: ${value}` : value];
      });
      out.push(`• ${first}${labelled.length ? ` — ${labelled.join(" · ")}` : ""}`);
    }
    head = null;
    rows = [];
  };
  for (const line of (markdown ?? "").replace(/\r\n/g, "\n").split("\n")) {
    if (TABLE_ROW.test(line)) {
      const cells = line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cell.trim());
      if (cells.every((cell) => !cell || TABLE_RULE.test(cell))) continue;
      if (head === null) head = cells;
      else rows.push(cells);
      continue;
    }
    if (head !== null) flush();
    const heading = /^\s*#{1,6}\s+(.*)$/.exec(line);
    out.push(heading ? `*${heading[1].replace(/\*\*/g, "").trim()}*` : line);
  }
  if (head !== null) flush();
  const base = (appUrl ?? "").replace(/\/+$/, "");
  return out
    .join("\n")
    .replace(/\*\*(.+?)\*\*/g, "*$1*")
    .replace(/__(.+?)__/g, "*$1*")
    .replace(/`{1,3}([^`]+)`{1,3}/g, "$1")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, "$1 ($2)")
    .replace(/\[([^\]]+)\]\((\/[^)\s]*)\)/g, (_, label: string, path: string) =>
      base ? `${label} (${base}${path})` : label,
    )
    .replace(/^(\s*)[-+]\s+/gm, "$1• ")
    .replace(/^(\s*)\*\s+/gm, "$1• ")
    .replace(/^\s*([-*_]\s*){3,}$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Split on paragraph boundaries so each part fits one WhatsApp message. */
export function chunkWhatsAppText(text: string, max = WHATSAPP_MAX_TEXT): string[] {
  const parts: string[] = [];
  let current = "";
  for (let paragraph of text.split("\n\n")) {
    if (current && current.length + paragraph.length + 2 > max) {
      parts.push(current);
      current = "";
    }
    while (paragraph.length > max) {
      parts.push(paragraph.slice(0, max));
      paragraph = paragraph.slice(max);
    }
    current = current ? `${current}\n\n${paragraph}` : paragraph;
  }
  if (current.trim()) parts.push(current);
  return parts;
}

/** The final WhatsApp reply: the answer, then the suggested next step on its own line. */
export function composeWhatsAppReply(
  answer: string,
  nextStep?: string | null,
  appUrl?: string,
) {
  const body = toWhatsAppText(answer, appUrl);
  const next = nextStep?.trim() ? toWhatsAppText(nextStep, appUrl) : "";
  return next ? `${body}\n\n_הצעה להמשך:_ ${next}` : body;
}
