import { after } from "next/server";
import { runBinaAiChat } from "@/lib/ai/chat-orchestrator";
import { loadSalesAuthorization } from "@/lib/auth/sales-session";
import { runSalesChat } from "@/lib/data/sales-chat";
import {
  loadWhatsAppHistory,
  recordWhatsAppInbound,
  resolveWhatsAppSender,
  setWhatsAppAiSession,
} from "@/lib/data/whatsapp";
import type { WhatsAppInboundDeps } from "@/lib/whatsapp/inbound";
import { whatsAppMemoryContext } from "@/lib/whatsapp/memory-hook";
import { sendWhatsAppText } from "@/lib/whatsapp/send";

/** The real wiring of the inbound handler: each user's own scope, server-side. */
export function createWhatsAppDeps(): WhatsAppInboundDeps {
  return {
    resolveSender: resolveWhatsAppSender,
    recordInbound: recordWhatsAppInbound,
    send: sendWhatsAppText,
    loadSalesAuthorization: (userId) => loadSalesAuthorization(userId),
    // Memory (p6) is opened inside both chats for the linked user; mark its writes as WhatsApp.
    runSalesChat: (input) => runSalesChat({ ...input, memorySource: "whatsapp" }),
    runAdminChat: (input) => runBinaAiChat({ ...input, memorySource: "whatsapp" }),
    loadHistory: loadWhatsAppHistory,
    saveAiSession: setWhatsAppAiSession,
    memoryContext: whatsAppMemoryContext,
    appUrl: process.env.PUBLIC_APP_URL ?? process.env.RENDER_EXTERNAL_URL,
  };
}

/**
 * Meta wants a 200 within seconds and redelivers otherwise; an AI answer can take a minute.
 * The work runs after the response (Next.js after()); redeliveries are dropped by message id.
 */
export function scheduleWhatsAppWork(work: () => Promise<void>) {
  try {
    after(work);
  } catch {
    void work();
  }
}
