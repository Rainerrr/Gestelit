import { NextResponse } from "next/server";
import { ForbiddenError, NotFoundError, UnauthorizedError, requireAdminPassword } from "@/lib/auth/permissions";
import { aiErrorResponse, isAiSessionId } from "@/lib/ai/http";
import { runBinaAiChat, type AiChatEvent, type AiChatResponse } from "@/lib/ai/chat-orchestrator";
import { checkInMemoryRateLimit } from "@/lib/ai/rate-limit";

export const dynamic = "force-dynamic";
const MAX_MESSAGE_CHARS = Number(process.env.AI_MAX_PROMPT_CHARS ?? 4000);
const MAX_LABEL_CHARS = 120;

const encoder = new TextEncoder();
type StreamEvent = AiChatEvent | { type: "answer"; answer: AiChatResponse } | { type: "error"; error: string };
const sse = (event: StreamEvent) => encoder.encode(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);

const streamErrorCode = (error: unknown) =>
  error instanceof UnauthorizedError ? "UNAUTHORIZED"
  : error instanceof ForbiddenError ? "FORBIDDEN"
  : error instanceof NotFoundError ? "NOT_FOUND"
  : "AI_CHAT_FAILED";

/**
 * POST /api/admin/ai/chat — the ✦ שאלו answer.
 * JSON (unchanged): one AiChatResponse when it is done.
 * SSE (decision Q5, admin spec §4.8): with `?stream=1` and `Accept: text/event-stream`, the same run streams
 * `stage` {tool,label} · `stage_done` {tool,rows} · `stage_failed` · `table` {artifact} (before the prose) and ends
 * with `answer` {answer} or `error` {error}. A stream keeps running when the browser goes away (closing the dock),
 * bounded by the server deadline, so the answer still lands in the history.
 */
export async function POST(request: Request) {
  try {
    const auth = await requireAdminPassword(request, {
      allowQueryPassword: false,
    });
    const limiterKey = `user:${auth.user.id}`;
    const rate = checkInMemoryRateLimit(limiterKey);
    if (!rate.allowed) {
      return NextResponse.json(
        {
          error: "RATE_LIMITED",
          resetAt: new Date(rate.resetAt).toISOString(),
        },
        {
          status: 429,
          headers: {
            "Retry-After": String(
              Math.max(1, Math.ceil((rate.resetAt - Date.now()) / 1000)),
            ),
            "X-RateLimit-Limit": String(rate.limit),
            "X-RateLimit-Remaining": "0",
          },
        },
      );
    }

    const body = await request.json().catch(() => null);
    if (!body || typeof body.message !== "string" || !body.message.trim()) {
      return NextResponse.json({ error: "INVALID_MESSAGE" }, { status: 400 });
    }

    if (body.message.length > MAX_MESSAGE_CHARS) {
      return NextResponse.json(
        { error: "MESSAGE_TOO_LONG", maxChars: MAX_MESSAGE_CHARS },
        { status: 413 },
      );
    }

    if (body.sessionId != null && !isAiSessionId(body.sessionId)) {
      return NextResponse.json(
        { error: "INVALID_SESSION_ID" },
        { status: 400 },
      );
    }

    const input = {
      message: body.message.trim(),
      label: typeof body.label === "string" && body.label.trim() ? body.label.trim().slice(0, MAX_LABEL_CHARS) : null,
      identity: auth.user.id,
      role: auth.user.portal_role,
      sessionId: typeof body.sessionId === "string" ? body.sessionId : null,
      context:
        body.context && typeof body.context === "object" && !Array.isArray(body.context) ? body.context : {},
    };

    const wantsStream =
      new URL(request.url).searchParams.get("stream") === "1" &&
      (request.headers.get("accept") ?? "").includes("text/event-stream");

    if (!wantsStream) {
      const response = await runBinaAiChat({ ...input, signal: request.signal });
      return NextResponse.json(response);
    }

    let closed = false;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const send = (event: StreamEvent) => {
          if (closed) return;
          try {
            controller.enqueue(sse(event));
          } catch {
            closed = true; // the browser went away; the run continues and is saved
          }
        };
        // Comment line: some proxies flush only after the first bytes.
        controller.enqueue(encoder.encode(": open\n\n"));
        runBinaAiChat({ ...input, onEvent: send })
          .then((answer) => send({ type: "answer", answer }))
          .catch((error) => send({ type: "error", error: streamErrorCode(error) }))
          .finally(() => {
            if (closed) return;
            closed = true;
            try {
              controller.close();
            } catch {
              // already closed
            }
          });
      },
      cancel() {
        closed = true;
      },
    });
    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
  } catch (error) {
    return aiErrorResponse(error, "AI_CHAT_FAILED");
  }
}
