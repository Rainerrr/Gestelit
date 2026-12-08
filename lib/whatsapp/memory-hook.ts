/**
 * INTEGRATOR HOOK — AI memory (work package p6).
 *
 * p6 provides buildMemoryContext(userId, { text }) in lib/ai/memory/context.ts. That file did
 * not exist on this branch, so this hook returns null and WhatsApp answers run without
 * memory. When merging p6, replace the body with:
 *
 *   import { buildMemoryContext } from "@/lib/ai/memory/context";
 *   export async function whatsAppMemoryContext(userId: string, text: string) {
 *     const memory = await buildMemoryContext(userId, { text });
 *     return typeof memory === "string" ? memory : (memory?.text ?? null);
 *   }
 *
 * The result is passed to the AI as untrusted context of the linked user only (the user is
 * resolved from the verified phone, never from the message), and failures never block a reply.
 */
export async function whatsAppMemoryContext(
  userId: string,
  text: string,
): Promise<string | null> {
  void userId;
  void text;
  return null;
}
