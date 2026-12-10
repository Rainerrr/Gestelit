import { getMemoryService } from "@/lib/ai/memory/service";
import { memoryActor, memoryError, memoryJson, readJson } from "@/lib/ai/memory/route-helpers";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string }> };

/** One page with its links and backlinks. */
export async function GET(request: Request, { params }: Params) {
  try {
    const actor = await memoryActor(request, false);
    const found = await (await getMemoryService()).read(actor, { id: (await params).id });
    if (!found) throw new Error("MEMORY_NOT_FOUND");
    return memoryJson(found);
  } catch (error) {
    return memoryError(error);
  }
}

/** Edit: title (links to it follow), body, kind, pinned, other names. */
export async function PATCH(request: Request, { params }: Params) {
  try {
    const actor = await memoryActor(request, true);
    const body = await readJson(request);
    const text = (key: string) => (typeof body[key] === "string" ? (body[key] as string) : undefined);
    const page = await (await getMemoryService()).update(actor, (await params).id, {
      title: text("title"),
      body: text("body"),
      kind: text("kind"),
      pinned: typeof body.pinned === "boolean" ? body.pinned : undefined,
      aliases: Array.isArray(body.aliases) ? body.aliases : undefined,
    });
    return memoryJson({ page });
  } catch (error) {
    return memoryError(error);
  }
}

export async function DELETE(request: Request, { params }: Params) {
  try {
    const actor = await memoryActor(request, true);
    const removed = await (await getMemoryService()).remove(actor, (await params).id);
    if (!removed) throw new Error("MEMORY_NOT_FOUND");
    return memoryJson({ removed: true });
  } catch (error) {
    return memoryError(error);
  }
}
