/**
 * The client limit of one ✦ question (admin spec §4.8, A9): 180 s, after which the dock stops waiting and keeps
 * whatever tables and charts already streamed in. The waiting itself is drawn by ThinkingIndicator
 * (components/ai/assistant-states.tsx).
 */
export const ASK_LIMIT_MS = 180_000;
