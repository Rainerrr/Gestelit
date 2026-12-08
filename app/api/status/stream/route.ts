export const dynamic = "force-dynamic";
export const revalidate = 0;

const STATUS_STREAM_TICKS = 3;
const TICK_MS = 400;
const encoder = new TextEncoder();

/**
 * Public test stream for the /status page: three small events, then "done".
 * If an office proxy buffers or blocks event streams, the browser never sees
 * "done" and the page shows a red dot. No data, no auth.
 */
export async function GET(request: Request) {
  let timer: ReturnType<typeof setInterval> | null = null;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let sent = 0;
      const close = () => {
        if (timer) clearInterval(timer);
        timer = null;
        try {
          controller.close();
        } catch {
          // already closed
        }
      };
      controller.enqueue(encoder.encode("retry: 60000\n\n"));
      timer = setInterval(() => {
        sent += 1;
        if (sent <= STATUS_STREAM_TICKS) {
          controller.enqueue(
            encoder.encode(`event: tick\ndata: ${sent}\n\n`),
          );
          return;
        }
        controller.enqueue(encoder.encode("event: done\ndata: ok\n\n"));
        close();
      }, TICK_MS);
      request.signal.addEventListener("abort", close);
    },
    cancel() {
      if (timer) clearInterval(timer);
      timer = null;
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
