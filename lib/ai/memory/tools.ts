import { MEMORY_KINDS, unwiki } from "./core";
import { getMemoryService, type MemoryActor, type MemoryService } from "./service";

/**
 * The memory tools offered to the model, in every chat and for every role. They carry no identity argument: the
 * caller binds them to the signed-in user from the session. A call that tries to name a user is refused.
 */
export const MEMORY_TOOL_NAMES = ["memory_search", "memory_read", "memory_write", "memory_forget"] as const;
export type MemoryToolName = (typeof MEMORY_TOOL_NAMES)[number];
export const isMemoryTool = (name: string): name is MemoryToolName => (MEMORY_TOOL_NAMES as readonly string[]).includes(name);

export const memoryToolDefinitions = [
  {
    type: "function" as const,
    name: "memory_search",
    description: "Search the signed-in user's own memory pages for words (title, other names, text). Returns the best pages with the lines that matched.",
    parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"], additionalProperties: false },
  },
  {
    type: "function" as const,
    name: "memory_read",
    description: "Open one page of the signed-in user's own memory by title, with its links and the pages linking to it.",
    parameters: { type: "object", properties: { title: { type: "string" } }, required: ["title"], additionalProperties: false },
  },
  {
    type: "function" as const,
    name: "memory_write",
    description:
      "Save to the signed-in user's own memory. append = one short durable fact added as a dated bullet to the page (the page is created if new) — preferred. body = replace the whole page, ONLY when the user asks to rewrite it. Personal preferences go on the page 'עליי'. kind: " +
      MEMORY_KINDS.join("|") +
      ". aliases: other names (customer or supplier code, other spellings). ref: 'customer:<code>' or 'supplier:<code>' when known. Link related pages with [[Title]]. Never store secrets or other people's HR details.",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string" },
        append: { type: "string" },
        body: { type: "string" },
        kind: { type: "string", enum: [...MEMORY_KINDS] },
        aliases: { type: "array", items: { type: "string" } },
        ref: { type: "string" },
      },
      required: ["title"],
      additionalProperties: false,
    },
  },
  {
    type: "function" as const,
    name: "memory_forget",
    description: "Forget something in the signed-in user's own memory when they ask: text = remove the lines of the page that contain it; without text the whole page is deleted.",
    parameters: { type: "object", properties: { title: { type: "string" }, text: { type: "string" } }, required: ["title"], additionalProperties: false },
  },
];

const IDENTITY_KEYS = ["user_id", "userId", "user", "email", "owner", "owner_id", "sales_user_id", "identity"];
const str = (value: unknown) => (typeof value === "string" ? value : undefined);
const MEMORY_SOURCE_LABEL = "הזיכרון שלי";

export type MemoryToolResult = { name: string; data: unknown; rowCount: number; sources: string[]; freshness: null; wrote?: boolean };

/** Runs one memory tool for the actor (from the session). Throws a MEMORY_* code on a refused or invalid call. */
export const runMemoryTool = async (
  name: string,
  args: Record<string, unknown>,
  actor: MemoryActor,
  service?: MemoryService,
): Promise<MemoryToolResult> => {
  if (!isMemoryTool(name)) throw new Error("MEMORY_TOOL_UNKNOWN");
  if (IDENTITY_KEYS.some((key) => key in (args ?? {}))) throw new Error("MEMORY_SCOPE_FORBIDDEN");
  const memory = service ?? (await getMemoryService());
  const done = (data: unknown, rowCount: number, wrote = false): MemoryToolResult => ({ name, data, rowCount, sources: [MEMORY_SOURCE_LABEL], freshness: null, wrote });
  switch (name) {
    case "memory_search": {
      const pages = await memory.search(actor, str(args.query) ?? "");
      return done({ pages }, pages.length);
    }
    case "memory_read": {
      const found = await memory.read(actor, { title: str(args.title) ?? "" });
      if (!found) {
        const similar = await memory.search(actor, str(args.title) ?? "", 5);
        return done({ page: null, note: "No page with that title.", similar: similar.map((page) => page.title) }, 0);
      }
      const { page, links, backlinks } = found;
      return done(
        {
          page: { title: page.title, kind: page.kind, aliases: page.aliases, ref: page.ref, body: page.body, updatedAt: page.updated_at },
          links: links.map((link) => ({ title: link.title, written: link.exists })),
          backlinks: backlinks.map((link) => link.title),
        },
        1,
      );
    }
    case "memory_write": {
      const append = str(args.append);
      const body = str(args.body);
      if (!append?.trim() && body === undefined) throw new Error("MEMORY_NOTHING_TO_WRITE");
      const result = await memory.write(actor, {
        title: str(args.title) ?? "",
        append,
        body: append?.trim() ? undefined : body,
        kind: str(args.kind),
        aliases: args.aliases,
        ref: str(args.ref),
      });
      return done(
        {
          saved: !result.already,
          already: result.already,
          created: result.created,
          title: result.page.title,
          next: result.already ? "Already in memory; no need to mention it." : "Tell the user briefly: שמרתי בזיכרון.",
        },
        1,
        !result.already,
      );
    }
    case "memory_forget": {
      const result = await memory.forget(actor, { title: str(args.title) ?? "", text: str(args.text) });
      return done(result, result.forgotten ? 1 : 0, Boolean(result.forgotten));
    }
  }
};

/** Answers may quote page links; users see plain names. */
export { unwiki };
