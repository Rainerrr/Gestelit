import { buildGraph } from "@/lib/ai/memory/core";
import { getMemoryService } from "@/lib/ai/memory/service";
import { memoryActor, memoryError, memoryJson, readJson } from "@/lib/ai/memory/route-helpers";

export const dynamic = "force-dynamic";

/** The signed-in user's memory: every page (no bodies) and the graph. */
export async function GET(request: Request) {
  try {
    const actor = await memoryActor(request, false);
    const pages = await (await getMemoryService()).list(actor);
    return memoryJson({ pages, graph: buildGraph(pages) });
  } catch (error) {
    return memoryError(error);
  }
}

/** A new page (or the existing page with that title, unchanged). */
export async function POST(request: Request) {
  try {
    const actor = await memoryActor(request, true);
    const body = await readJson(request);
    const memory = await getMemoryService();
    const title = typeof body.title === "string" ? body.title : "";
    const existing = await memory.read(actor, { title });
    if (existing) return memoryJson({ page: existing.page, existing: true });
    const result = await memory.write(actor, {
      title,
      body: typeof body.body === "string" ? body.body : "",
      kind: typeof body.kind === "string" ? body.kind : undefined,
      pinned: typeof body.pinned === "boolean" ? body.pinned : undefined,
    });
    return memoryJson({ page: result.page, existing: false }, 201);
  } catch (error) {
    return memoryError(error);
  }
}

/** Wipe the whole memory. Needs { confirm: "wipe" }. */
export async function DELETE(request: Request) {
  try {
    const actor = await memoryActor(request, true);
    const body = await readJson(request);
    if (body.confirm !== "wipe") throw new Error("MEMORY_CONFIRM_REQUIRED");
    return memoryJson(await (await getMemoryService()).wipe(actor));
  } catch (error) {
    return memoryError(error);
  }
}
