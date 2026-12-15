/** An interactive read took too long to return a usable response. */
export class ReadTimeoutError extends Error {
  constructor() {
    super("READ_TIMEOUT");
    this.name = "ReadTimeoutError";
  }
}

/** Bound the complete read, including parsing, and propagate cancellation to its network request. */
export async function withReadDeadline<T>(
  read: (signal: AbortSignal) => Promise<T>,
  options: { signal?: AbortSignal | null; timeoutMs?: number } = {},
): Promise<T> {
  const source = options.signal;
  const controller = new AbortController();
  let reason: Error | DOMException = new DOMException("Read aborted", "AbortError");
  const cancel = () => controller.abort();
  if (source?.aborted) cancel();
  else source?.addEventListener("abort", cancel, { once: true });

  const timer = setTimeout(() => {
    reason = new ReadTimeoutError();
    controller.abort();
  }, options.timeoutMs ?? 15_000);
  try {
    const signal = controller.signal;
    return await new Promise<T>((resolve, reject) => {
      if (signal.aborted) {
        reject(reason);
        return;
      }
      signal.addEventListener("abort", () => reject(reason), { once: true });
      Promise.resolve().then(() => read(signal)).then(resolve, reject);
    });
  } finally {
    clearTimeout(timer);
    source?.removeEventListener("abort", cancel);
  }
}
