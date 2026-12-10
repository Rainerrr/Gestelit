/**
 * AI memory on WhatsApp (work package p6), as integrated.
 *
 * runSalesChat and runBinaAiChat open the memory turn themselves (openMemoryTurn) for the
 * user they run as, which on WhatsApp is the user resolved from the verified phone link,
 * never from the message. They add the memory rules, the memory context block and the
 * memory tools, and lib/whatsapp/runtime.ts marks their writes with source "whatsapp".
 * Adding memory here as well would send it twice (and cut to 500 characters inside the
 * screen context), so this hook stays a no-op. It is kept so the inbound handler's
 * contract and its tests stay unchanged.
 */
export async function whatsAppMemoryContext(
  userId: string,
  text: string,
): Promise<string | null> {
  void userId;
  void text;
  return null;
}
