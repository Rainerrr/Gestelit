import type { MemorySource } from "./core";
import { memoryContextInput, MEMORY_PROMPT_RULES } from "./prompt";
import { getMemoryService, type MemoryService } from "./service";
import { isMemoryTool, memoryToolDefinitions, runMemoryTool, type MemoryWriteRecord } from "./tools";

/**
 * One chat turn's view of the user's memory, for any chat (admin/purchasing orchestrator, sales chat, WhatsApp):
 *
 *   const memory = await openMemoryTurn({ userId: <session user id>, source: "chat", text: message, screen: context });
 *   instructions: system + memory.rules
 *   input: question + memory.context
 *   tools: [...tools, ...memory.tools]
 *   in the tool loop: if (memory.handles(call.name)) output = await memory.runJson(call.name, call.arguments)
 *
 * It never throws: when memory is unavailable the context is empty and the tools answer with an error code,
 * so a memory problem can never break the chat. userId must come from the session, never from the request body.
 */
export const MEMORY_CALLS_PER_TURN = 6;

export type MemoryTurn = {
  rules: string;
  context: string;
  tools: Array<(typeof memoryToolDefinitions)[number] & { strict: false }>;
  handles: (name: string) => boolean;
  runJson: (name: string, rawArgs: string | Record<string, unknown> | null | undefined) => Promise<string>;
  /** Pages written during this turn (titles), e.g. for a small "saved to memory" note in the UI. */
  written: string[];
  /** The writes of this turn (page, text, what it replaced), for "נשמר בזיכרון: … · ביטול". Never sent to the model. */
  writes: MemoryWriteRecord[];
  /**
   * True once a memory call in this turn returned content or changed memory (a page found,
   * read, written or forgotten). Lets a chat skip the "missing data" downgrade on a turn
   * that only used memory, and cite the memory as a source. No params are recorded.
   */
  used: () => boolean;
};

/** Label for the user's memory as an answer source (the chat shows it as is). */
export const MEMORY_SOURCE = "הזיכרון שלי";

const parseArgs = (raw: string | Record<string, unknown> | null | undefined): Record<string, unknown> => {
  if (raw && typeof raw === "object") return raw;
  try {
    const parsed = JSON.parse(raw || "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
};

export const openMemoryTurn = async (input: {
  userId: string;
  source: MemorySource;
  text?: string;
  screen?: Record<string, unknown> | null;
  refs?: string[];
  service?: MemoryService;
}): Promise<MemoryTurn> => {
  const actor = { userId: input.userId, source: input.source };
  let service: MemoryService | null = input.service ?? null;
  let context = "";
  try {
    service ??= await getMemoryService();
    context = await service.context(actor, { text: input.text, screen: input.screen, refs: input.refs });
  } catch (error) {
    console.warn("AI_MEMORY_CONTEXT_UNAVAILABLE", { code: error instanceof Error ? error.message : "UNKNOWN" });
  }
  let calls = 0;
  let used = false;
  const written: string[] = [];
  const writes: MemoryWriteRecord[] = [];
  return {
    rules: `\n${MEMORY_PROMPT_RULES}`,
    context: memoryContextInput(context),
    tools: memoryToolDefinitions.map((tool) => ({ ...tool, strict: false as const })),
    handles: isMemoryTool,
    written,
    writes,
    used: () => used,
    async runJson(name, rawArgs) {
      if (++calls > MEMORY_CALLS_PER_TURN) return JSON.stringify({ error: "MEMORY_CALL_LIMIT_REACHED" });
      try {
        if (!service) service = await getMemoryService();
        const { write, ...result } = await runMemoryTool(name, parseArgs(rawArgs), actor, service);
        if (write) writes.push(write);
        if (result.rowCount > 0 || result.wrote) used = true;
        if (result.wrote && result.data && typeof result.data === "object" && "title" in result.data) written.push(String(result.data.title));
        if (result.wrote && result.data && typeof result.data === "object" && "page" in result.data && typeof result.data.page === "string") written.push(result.data.page);
        return JSON.stringify(result);
      } catch (error) {
        const code = error instanceof Error && /^MEMORY_[A-Z_]+$/.test(error.message) ? error.message : "MEMORY_UNAVAILABLE";
        return JSON.stringify({ error: code });
      }
    },
  };
};

/** The memory tool definitions alone, for a chat that builds its tool list before the turn is opened. */
export const memoryToolsForChat = () => memoryToolDefinitions.map((tool) => ({ ...tool, strict: false as const }));
