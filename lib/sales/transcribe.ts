import OpenAI from "openai";

/** MediaRecorder output: Chrome/Android give webm (opus), Safari/iOS give mp4 (aac). */
const AUDIO_EXTENSIONS: Record<string, string> = {
  "audio/webm": "webm",
  "video/webm": "webm",
  "audio/mp4": "mp4",
  "video/mp4": "mp4",
  "audio/x-m4a": "m4a",
  "audio/m4a": "m4a",
  "audio/aac": "m4a",
  "audio/mpeg": "mp3",
  "audio/ogg": "ogg",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
};

/** 10 MB: several minutes of opus/aac speech; OpenAI's own limit is 25 MB. */
export const SALES_TRANSCRIBE_MAX_BYTES = 10 * 1024 * 1024;
export const SALES_TRANSCRIBE_DEFAULT_MODEL = "gpt-4o-mini-transcribe";

/** Base MIME type without codec parameters ("audio/webm;codecs=opus" -> "audio/webm"). */
export function baseAudioType(type: string | null | undefined) {
  return (type ?? "").split(";")[0].trim().toLowerCase();
}

/** Throws SALES_AUDIO_REQUIRED / SALES_AUDIO_TOO_LARGE / SALES_AUDIO_TYPE_INVALID; returns the file extension. */
export function validateSalesAudio(file: File | null | undefined) {
  if (!file || file.size === 0) throw new Error("SALES_AUDIO_REQUIRED");
  if (file.size > SALES_TRANSCRIBE_MAX_BYTES) throw new Error("SALES_AUDIO_TOO_LARGE");
  const extension = AUDIO_EXTENSIONS[baseAudioType(file.type)];
  if (!extension) throw new Error("SALES_AUDIO_TYPE_INVALID");
  return extension;
}

export type SalesTranscription =
  | { text: string }
  | { unavailable: true; reason: "not_configured" | "failed" };

/**
 * Hebrew speech to text with the app's OpenAI key (OPENAI_API_KEY; OPENAI_BASE_URL is honoured by the SDK).
 * Model: OPENAI_TRANSCRIBE_MODEL, default gpt-4o-mini-transcribe. Never throws for a provider problem:
 * the caller gets { unavailable: true } and falls back to the browser's speech recognition.
 */
export async function transcribeSalesAudio(input: File | null, options: { client?: Pick<OpenAI, "audio"> } = {}): Promise<SalesTranscription> {
  const extension = validateSalesAudio(input);
  const file = input as File;
  const apiKey = process.env.OPENAI_API_KEY;
  if (!options.client && !apiKey) return { unavailable: true, reason: "not_configured" };
  const client = options.client ?? new OpenAI({ apiKey, timeout: 60_000, maxRetries: 0 });
  const model = process.env.OPENAI_TRANSCRIBE_MODEL?.trim() || SALES_TRANSCRIBE_DEFAULT_MODEL;
  try {
    // The provider detects the format from the file name, so the name carries the real extension.
    const upload = new File([await file.arrayBuffer()], `voice-note.${extension}`, { type: baseAudioType(file.type) });
    const result = await client.audio.transcriptions.create({ file: upload, model, language: "he", response_format: "json" });
    const text = typeof result === "string" ? result : (result as { text?: unknown }).text;
    return { text: typeof text === "string" ? text.trim() : "" };
  } catch (error) {
    console.error("SALES_TRANSCRIBE_FAILED", error instanceof Error ? error.message : error);
    return { unavailable: true, reason: "failed" };
  }
}
