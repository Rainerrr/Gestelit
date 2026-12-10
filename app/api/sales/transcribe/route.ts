import { NextResponse } from "next/server";
import { requireSalesScope } from "@/lib/auth/sales-session";
import { checkInMemoryRateLimit } from "@/lib/ai/rate-limit";
import { SALES_TRANSCRIBE_MAX_BYTES, transcribeSalesAudio } from "@/lib/sales/transcribe";
import { salesErrorResponse } from "@/lib/sales/route-error";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Voice note to text (B1). multipart/form-data with one file field "audio" (MediaRecorder webm or mp4, max 10 MB).
 * 200 { text } or 200 { unavailable: true, reason } (no key / provider error: fall back to browser speech).
 */
export async function POST(request: Request) {
  try {
    const user = await requireSalesScope("sales_activity_write");
    const declared = Number(request.headers.get("content-length") ?? 0);
    // Multipart overhead is small; refuse clearly oversized bodies before reading them.
    if (declared > SALES_TRANSCRIBE_MAX_BYTES + 64 * 1024) {
      return NextResponse.json({ error: "SALES_AUDIO_TOO_LARGE" }, { status: 413 });
    }
    const rate = checkInMemoryRateLimit(`sales-transcribe:${user.id}`, { limit: 20 });
    if (!rate.allowed) {
      return NextResponse.json({ error: "RATE_LIMITED", resetAt: new Date(rate.resetAt).toISOString() }, { status: 429 });
    }
    const form = await request.formData().catch(() => null);
    const audio = form?.get("audio");
    const result = await transcribeSalesAudio(audio instanceof File ? audio : null);
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    if (code === "SALES_AUDIO_TOO_LARGE") return NextResponse.json({ error: code }, { status: 413 });
    if (code === "SALES_AUDIO_TYPE_INVALID") return NextResponse.json({ error: code }, { status: 415 });
    return salesErrorResponse(error, "SALES_TRANSCRIBE_FAILED");
  }
}
