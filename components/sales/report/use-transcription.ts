"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { transcribeAudio } from "./report-ai";

/**
 * Voice note recording (spec §4.4 Voice): server transcription first (MediaRecorder → POST transcribe), browser
 * SpeechRecognition (continuous, he-IL) as the fallback. Once the server says it is unavailable, later recordings in
 * this tab go straight to the browser. Where the browser allows two mic consumers (not iOS), the browser recogniser
 * runs alongside the recorder as a backup, so the first recording is not lost when the server is unavailable.
 */

export type TranscriptionPhase = "idle" | "recording" | "transcribing";

const MIC_DENIED = "אין גישה למיקרופון. אפשר להקליד.";
const FAILED = "לא הצלחנו לתמלל. נסו שוב או הקלידו.";
/** Spoken notes are short; 5 minutes keeps the upload far under the 10 MB limit. */
const MAX_MS = 5 * 60_000;

type Recognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: { resultIndex?: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal?: boolean }> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  start: () => void;
  stop: () => void;
  abort?: () => void;
};
type RecognitionCtor = new () => Recognition;

function recognitionCtor(): RecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as typeof window & { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const isIOS = () => typeof navigator !== "undefined" && /iPad|iPhone|iPod/.test(navigator.userAgent);

function recorderType() {
  if (typeof MediaRecorder === "undefined") return null;
  for (const type of ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"])
    if (MediaRecorder.isTypeSupported?.(type)) return type;
  return "";
}

/** Tab-wide: "unavailable" after the server answered { unavailable } once. */
let serverState: "unknown" | "available" | "unavailable" = "unknown";

function collectFinal(results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal?: boolean }>) {
  return Array.from(results)
    .filter((result) => result.isFinal !== false)
    .map((result) => result[0]?.transcript ?? "")
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

export function useTranscription({ onText }: { onText: (text: string) => void }) {
  const [phase, setPhase] = useState<TranscriptionPhase>("idle");
  const [elapsed, setElapsed] = useState(0);
  const [level, setLevel] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [browserMode, setBrowserMode] = useState(false);

  const onTextRef = useRef(onText);
  useEffect(() => {
    onTextRef.current = onText;
  });

  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recognitionRef = useRef<Recognition | null>(null);
  const backupTextRef = useRef("");
  const audioRef = useRef<AudioContext | null>(null);
  const timersRef = useRef<{ tick?: ReturnType<typeof setInterval>; max?: ReturnType<typeof setTimeout>; raf?: number }>({});
  const abortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  const releaseDevices = useCallback(() => {
    const timers = timersRef.current;
    if (timers.tick) clearInterval(timers.tick);
    if (timers.max) clearTimeout(timers.max);
    if (timers.raf) cancelAnimationFrame(timers.raf);
    timersRef.current = {};
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    void audioRef.current?.close().catch(() => undefined);
    audioRef.current = null;
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
      try {
        if (recorderRef.current?.state === "recording") recorderRef.current.stop();
      } catch {
        // already stopped
      }
      recognitionRef.current?.abort?.();
      releaseDevices();
    };
  }, [releaseDevices]);

  const startClock = useCallback((stop: () => void) => {
    const startedAt = Date.now();
    setElapsed(0);
    timersRef.current.tick = setInterval(() => setElapsed(Math.floor((Date.now() - startedAt) / 1000)), 250);
    timersRef.current.max = setTimeout(stop, MAX_MS);
  }, []);

  const startRecognition = useCallback((mode: "primary" | "backup"): Recognition | null => {
    const Ctor = recognitionCtor();
    if (!Ctor) return null;
    const recognition = new Ctor();
    recognition.lang = "he-IL";
    recognition.continuous = true;
    recognition.interimResults = false;
    let text = "";
    recognition.onresult = (event) => {
      text = collectFinal(event.results);
      if (mode === "backup") backupTextRef.current = text;
    };
    recognition.onerror = (event) => {
      if (mode === "backup") return;
      if (event.error === "not-allowed" || event.error === "service-not-allowed") setError(MIC_DENIED);
      else if (event.error !== "no-speech" && event.error !== "aborted") setError(FAILED);
    };
    recognition.onend = () => {
      if (mode === "backup") return;
      recognitionRef.current = null;
      releaseDevices();
      if (!mountedRef.current) return;
      setPhase("idle");
      if (text) onTextRef.current(text);
    };
    try {
      recognition.start();
    } catch {
      return null;
    }
    return recognition;
  }, [releaseDevices]);

  const stop = useCallback(() => {
    const recorder = recorderRef.current;
    if (recorder && recorder.state === "recording") {
      recorder.stop();
      return;
    }
    recognitionRef.current?.stop();
  }, []);

  const startBrowser = useCallback(() => {
    setBrowserMode(true);
    const recognition = startRecognition("primary");
    if (!recognition) {
      setError(FAILED);
      return;
    }
    recognitionRef.current = recognition;
    setPhase("recording");
    setLevel(0);
    startClock(() => recognitionRef.current?.stop());
  }, [startClock, startRecognition]);

  const meter = useCallback((stream: MediaStream) => {
    try {
      const Ctx = window.AudioContext ?? (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      const context = new Ctx();
      audioRef.current = context;
      const analyser = context.createAnalyser();
      analyser.fftSize = 256;
      context.createMediaStreamSource(stream).connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      let last = 0;
      const loop = (now: number) => {
        if (now - last > 100) {
          last = now;
          analyser.getByteTimeDomainData(data);
          let peak = 0;
          for (const value of data) peak = Math.max(peak, Math.abs(value - 128));
          setLevel(Math.min(1, peak / 64));
        }
        timersRef.current.raf = requestAnimationFrame(loop);
      };
      timersRef.current.raf = requestAnimationFrame(loop);
    } catch {
      // The level meter is decoration; recording works without it.
    }
  }, []);

  const finishRecording = useCallback(async (blob: Blob, backup: Recognition | null) => {
    backup?.stop();
    if (!mountedRef.current) return;
    if (blob.size === 0) {
      setPhase("idle");
      setError(FAILED);
      return;
    }
    setPhase("transcribing");
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const result = await transcribeAudio(blob, controller.signal);
      if (controller.signal.aborted || !mountedRef.current) return;
      if ("unavailable" in result) {
        serverState = "unavailable";
        const fallback = backupTextRef.current.trim();
        setBrowserMode(true);
        if (fallback) onTextRef.current(fallback);
        else setError(FAILED);
      } else {
        serverState = "available";
        if (result.text.trim()) onTextRef.current(result.text.trim());
        else setError(FAILED);
      }
    } catch {
      if (controller.signal.aborted || !mountedRef.current) return;
      const fallback = backupTextRef.current.trim();
      if (fallback) {
        setBrowserMode(true);
        onTextRef.current(fallback);
      } else setError(FAILED);
    } finally {
      if (mountedRef.current && !controller.signal.aborted) setPhase("idle");
    }
  }, []);

  const start = useCallback(async () => {
    if (phase !== "idle") return;
    setError(null);
    const type = recorderType();
    if (serverState === "unavailable" || type === null || !navigator.mediaDevices?.getUserMedia) {
      startBrowser();
      return;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (reason) {
      const name = reason instanceof DOMException ? reason.name : "";
      setError(name === "NotAllowedError" || name === "SecurityError" || name === "NotFoundError" ? MIC_DENIED : FAILED);
      return;
    }
    if (!mountedRef.current) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    streamRef.current = stream;
    let recorder: MediaRecorder;
    try {
      recorder = type ? new MediaRecorder(stream, { mimeType: type }) : new MediaRecorder(stream);
    } catch {
      releaseDevices();
      startBrowser();
      return;
    }
    const chunks: Blob[] = [];
    backupTextRef.current = "";
    const backup = serverState !== "available" && !isIOS() ? startRecognition("backup") : null;
    recorder.ondataavailable = (event) => {
      if (event.data.size) chunks.push(event.data);
    };
    recorder.onstop = () => {
      recorderRef.current = null;
      releaseDevices();
      void finishRecording(new Blob(chunks, { type: recorder.mimeType || type || "audio/webm" }), backup);
    };
    recorderRef.current = recorder;
    recorder.start(1000);
    setBrowserMode(false);
    setPhase("recording");
    meter(stream);
    startClock(() => {
      if (recorderRef.current?.state === "recording") recorderRef.current.stop();
    });
  }, [phase, startBrowser, releaseDevices, startRecognition, finishRecording, meter, startClock]);

  return { phase, elapsed, level, error, browserMode, start, stop, clearError: () => setError(null) };
}

export type Transcription = ReturnType<typeof useTranscription>;
