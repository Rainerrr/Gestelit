"use client";

import { Fragment, useEffect, useState, type ReactNode } from "react";
import { AlertCircle, ArrowUpLeft, Check, Lightbulb, RotateCcw, X } from "lucide-react";
import { Registration } from "./assistant-register";
import { PressIcon } from "@/components/kit/press-icons";
import "./assistant-press.css";
import { cn } from "@/lib/utils";
import { tokens } from "@/components/kit/tokens";
import { ArtifactSkeleton } from "@/components/ai/viz/chart-artifact";
import { useReducedMotion } from "@/components/ai/viz/use-reduced-motion";
import type { StageLine } from "@/components/ai/assistant-types";

/**
 * The designed states of ✦ שאלו (owner feedback 10 Dec 2026: "no states and no animations"):
 *   idle → Welcome · thinking → ThinkingIndicator (staged, Hebrew step names) · streaming → RevealText ·
 *   done · error → ErrorCard (retry) · long-running → the indicator's cancel.
 * Motion is short (150–300 ms), calm (fades, no bounce) and off under prefers-reduced-motion.
 * Shared by the admin dock and the sales ask panel.
 */

/* ---------- Streaming: words fade in ---------- */

const RUN = /([A-Za-z][A-Za-z0-9]*(?:[ ._/-][A-Za-z0-9]+)*|\d+(?:[.,:/\-–]⁠?\d+)*(?:%|\s?[₪$€])?)/g;

/**
 * The answer appears word by word (≈18 ms apart, at most ~0.7 s in all), keeping BidiText's LTR isolates whole so
 * "12,400 ₪" never splits. `animate` is false for answers loaded from history and under reduced motion.
 */
export function RevealText({ text, animate = true }: { text: string; animate?: boolean }) {
  const reduced = useReducedMotion();
  const parts = text.split(RUN);
  const step = Math.min(18, 700 / Math.max(1, text.split(/\s+/).length));
  let index = 0;
  const word = (content: ReactNode, key: string) => {
    const delay = Math.round(index++ * step);
    if (!animate || reduced) return <Fragment key={key}>{content}</Fragment>;
    return <span key={key} className="animate-in fade-in-0 fill-mode-both duration-300" style={{ animationDelay: `${delay}ms` }}>{content}</span>;
  };
  return (
    <>
      {parts.map((part, i) => {
        if (i % 2) return word(<bdi dir="ltr" className="[overflow-wrap:anywhere]">{part}</bdi>, `r${i}`);
        return part.split(/(\s+)/).map((chunk, j) => (/^\s+$/.test(chunk) || !chunk ? <Fragment key={`s${i}-${j}`}>{chunk}</Fragment> : word(chunk, `w${i}-${j}`)));
      })}
    </>
  );
}

/* ---------- Thinking: staged, with Hebrew step names ---------- */

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
/** The cancel shows here (beside the composer's stop) once a question runs this long. */
export const LONG_RUNNING_S = 20;
const REASSURE_S = 45;

function useTicker(startedAt: number | null) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!startedAt) return;
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [startedAt]);
  return now;
}

/** "קורא חשבוניות פתוחות" → "קורא חשבוניות פתוחות…"; a finished read with rows adds "· 23 שורות". */
const rowsText = (rows: number) => (rows === 1 ? "שורה אחת" : `${rows.toLocaleString("he-IL")} שורות`);

function Dots() {
  return (
    <span aria-hidden className="inline-flex gap-0.5 align-middle">
      {[0, 1, 2].map((dot) => <span key={dot} className="h-1 w-1 rounded-full bg-current motion-safe:animate-pulse" style={{ animationDelay: `${dot * 160}ms` }} />)}
    </span>
  );
}

/**
 * While the answer is being prepared: the step running now (with a breathing glyph), the finished steps checked
 * underneath, a skeleton of the artifact being built, the elapsed time, and after LONG_RUNNING_S a cancel.
 * Without streamed stages (sales), `phases` name the steps by elapsed time instead.
 */
export function ThinkingIndicator({ startedAt, stages, onCancel, phases, className }: {
  startedAt: number;
  stages: StageLine[];
  onCancel?: () => void;
  /** Step names by time when the server streams no stages: [[0, "קורא את נתוני המכירות"], [6, "מחשב"], …]. */
  phases?: Array<[number, string]>;
  className?: string;
}) {
  const now = useTicker(startedAt);
  const elapsed = Math.max(0, Math.floor((now - startedAt) / 1000));
  const running = stages.filter((stage) => !stage.done).at(-1) ?? null;
  const done = stages.filter((stage) => stage.done);
  // Seconds since the stages last changed: between reads the model is computing, then writing.
  const stageKey = stages.map((stage) => `${stage.tool}:${stage.done ? 1 : 0}`).join("|");
  const [changed, setChanged] = useState({ key: stageKey, at: now });
  if (changed.key !== stageKey) setChanged({ key: stageKey, at: now });
  const idle = (now - changed.at) / 1000;
  const current = running
    ? running.label
    : stages.length
      ? done.at(-1)?.tool === "render_chart" || idle >= 4 ? "מנסח תשובה" : "מחשב"
      : phases?.length
        ? [...phases].reverse().find(([at]) => elapsed >= at)?.[1] ?? phases[0][1]
        : "מבין את השאלה";
  const building = running?.tool === "render_chart" ? "chart" : running && /table|build_/.test(running.tool) ? "table" : null;

  return (
    <div role="status" aria-live="polite" className={cn("space-y-2.5 animate-in fade-in-0 duration-200 motion-reduce:animate-none", className)}>
      <div className="flex items-center gap-2 text-[14px]">
        <span aria-hidden className="sheet-progress" />
        <span className="font-medium">{current}…</span>
        <span className="text-muted-foreground"><Dots /></span>
        {elapsed > 0 && <span className="num ms-auto text-[12px] text-ink-3" aria-label={`עברו ${elapsed} שניות`}>{clock(elapsed)}</span>}
      </div>
      {done.length ? (
        <ul className="space-y-1 border-s-2 border-border ps-3 text-[12px] text-muted-foreground">
          {done.map((stage, index) => (
            <li key={`${stage.tool}-${index}`} className={cn("flex items-center gap-1.5 animate-in fade-in-0 slide-in-from-top-1 duration-200 motion-reduce:animate-none", stage.failed && "text-late")}>
              {stage.failed ? <X className="h-3 w-3" aria-hidden /> : <Check className="h-3 w-3 text-ok" aria-hidden />}
              <span>
                {stage.failed ? `לא הצלחתי לקרוא ${stage.label.replace(/^קורא\s+/, "")}` : stage.label}
                {!stage.failed && typeof stage.rows === "number" && stage.rows > 0 ? <> · <span className="num">{rowsText(stage.rows)}</span></> : null}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {building ? <ArtifactSkeleton kind={building} /> : null}
      {elapsed >= LONG_RUNNING_S ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md bg-sunken px-3 py-2 text-[12px] text-muted-foreground animate-in fade-in-0 duration-200 motion-reduce:animate-none">
          <span className="min-w-0 flex-1">{elapsed >= REASSURE_S ? "עדיין עובד. אפשר לסגור ולהמשיך לעבוד; התשובה תישמר בהיסטוריה." : "זה לוקח קצת יותר מהרגיל."}</span>
          {onCancel ? (
            <button type="button" onClick={onCancel} className={cn("h-7 rounded-md border bg-card px-2.5 text-[12px] font-medium text-foreground hover:bg-background", tokens.focusRing)}>ביטול</button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/* ---------- Error: what happened, and one retry ---------- */

export function ErrorCard({ message, onRetry, retryLabel = "נסו שוב", tone = "error", className }: {
  message: ReactNode;
  onRetry?: () => void;
  retryLabel?: string;
  /** "stopped": a cancelled question reads calm, not as a failure. */
  tone?: "error" | "stopped";
  className?: string;
}) {
  return (
    <div role="alert" className={cn("flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-[13px] animate-in fade-in-0 slide-in-from-bottom-1 duration-200 motion-reduce:animate-none", tone === "error" ? "border-late/30 bg-late-tint" : "bg-sunken", className)}>
      <AlertCircle className={cn("mt-0.5 h-4 w-4 shrink-0", tone === "error" ? "text-late" : "text-muted-foreground")} aria-hidden />
      <div className="min-w-0 flex-1 space-y-2">
        <p className="leading-5">{message}</p>
        {onRetry ? (
          <button type="button" onClick={onRetry} className={cn("inline-flex h-8 items-center gap-1.5 rounded-md border bg-card px-2.5 text-[13px] font-medium hover:bg-background", tokens.focusRing)}>
            <RotateCcw className="h-3.5 w-3.5" aria-hidden />
            {retryLabel}
          </button>
        ) : null}
      </div>
    </div>
  );
}

/* ---------- Idle: a short welcome, what I can do here, three questions ---------- */

export type WelcomeExample = { label: string; prompt?: string; kind?: "ask" | "export" | "digest"; onSelect?: () => void };

function QuestionIcon({ example }: { example: WelcomeExample }) {
  const symbol = /לחזור/.test(example.label) ? "followUps"
    : /לאספקה/.test(example.label) ? "dueToday"
    : /שיחות|דיברתי/.test(example.label) ? "followUps"
    : /הצע|מחיר/.test(example.label) ? "quote"
    : /לקוח|נציג|צוות/.test(example.label) ? "team"
    : /השווא|מול|גרף|פגישות/.test(example.label) ? "trend"
    : /עבוד|איחור/.test(example.label) ? "lateJobs" : "toRelease";
  return <span className="ask-symbol" data-symbol={symbol}><PressIcon name={symbol} /></span>;
}

/** A fan of offset paper leaves, drawn separately so the greeting can unfold without a looping animation. */
function PaperFan() {
  return (
    <svg className="ask-fan" viewBox="0 0 96 84" aria-hidden>
      {["#ffa97f", "#fa897c", "#ec76a4", "#b47ae9", "#8c63de", "#6044b9", "#483193"].map((color, index) =>
        <g key={color} style={{ transform: `rotate(${(index-3)*23}deg)`, transformOrigin: "48px 53px" }}>
          <path fill={color} d="M35 55V14Q35 6 43 6H61V47Q61 60 48 66Z" />
          <path fill="none" stroke="white" opacity=".55" d="M39 49V15Q39 10 44 10H57" />
        </g>,
      )}
    </svg>
  );
}

export function Welcome({ greeting, capabilities, examples, suggestion, onPick, disabled, notice, context, topicSelector, className }: {
  greeting: string;
  context?: string;
  /** "What I can do here", ≤3 bullets; shown on the first open of a page. */
  capabilities?: string[] | null;
  /** Three page-aware example questions. */
  topicSelector?: ReactNode;
  examples: WelcomeExample[];
  /** The page's one proactive suggestion (the launcher's badge), shown first. */
  suggestion?: { text: string; onSelect: () => void } | null;
  onPick: (example: WelcomeExample) => void;
  disabled?: boolean;
  /** One muted line the page needs ("העוזר לא קורא תוכן פניות עובדים."). */
  notice?: string | null;
  className?: string;
}) {
  const reduced = useReducedMotion();
  const appear = (index: number) => (reduced ? undefined : { animationDelay: `${60 + index * 50}ms` });
  return (
    <div className={cn("ask-welcome space-y-4", className)}>
      <div className="space-y-1 animate-in fade-in-0 slide-in-from-bottom-1 duration-300 motion-reduce:animate-none">
        {topicSelector ? <PaperFan /> : <Registration />}
        <h3 className="text-center text-[23px] font-semibold leading-7 tracking-tight">{greeting}</h3>
        {notice ? <p className="text-[13px] text-muted-foreground">{notice}</p> : null}
      </div>
      {suggestion ? (
        <button
          type="button"
          disabled={disabled}
          onClick={suggestion.onSelect}
          className={cn("group flex w-full items-start gap-2.5 rounded-xl border border-primary/20 bg-primary-tint px-3 py-3 text-start animate-in fade-in-0 slide-in-from-bottom-1 fill-mode-both duration-300 hover:border-primary/60 disabled:opacity-50 motion-reduce:animate-none", tokens.focusRing)}
          style={appear(0)}
        >
          <Lightbulb aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
          <span className="min-w-0 flex-1">
            <span className="block text-[12px] font-medium text-primary">מומלץ עכשיו</span>
            <span className="block text-[14px] leading-5">{suggestion.text.replace(/\s*›\s*$/, "")}</span>
          </span>
          <ArrowUpLeft aria-hidden className="h-4 w-4 self-center text-primary transition-transform duration-150 group-hover:-translate-x-0.5" />
        </button>
      ) : null}
      {examples.length ? (
        <div className={topicSelector ? "space-y-4" : "space-y-1.5"}>
          <p className={cn("text-[14px] font-medium text-muted-foreground", topicSelector && "text-center")} style={appear(2)}>{context ?? "שאלות לפי המסך הנוכחי"}</p>
          {topicSelector}
          <ul className="space-y-2">
            {examples.slice(0, 3).map((example, index) => (
              <li key={example.label} className="animate-in fade-in-0 slide-in-from-bottom-1 fill-mode-both duration-300 motion-reduce:animate-none" style={topicSelector ? undefined : appear(3 + index)}>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onPick(example)}
                  className={cn("group flex min-h-14 w-full items-center gap-3 rounded-2xl border bg-card p-2.5 text-start text-[15px] font-medium leading-5 transition-colors duration-150 hover:bg-primary-tint focus-visible:ring-inset disabled:opacity-50", tokens.focusRing)}
                >
                  <QuestionIcon example={example} />
                  <span className="min-w-0 flex-1">{example.label}</span>
                  <ArrowUpLeft aria-hidden className="h-4 w-4 shrink-0 text-ink-3 transition-transform group-hover:-translate-x-0.5 group-hover:text-primary" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {capabilities?.length ? (
        <details className="space-y-1.5 text-muted-foreground">
          <summary className="cursor-pointer py-2 text-[13px]">מה אפשר לשאול כאן?</summary>
          <ul className="space-y-1 text-[13px] leading-5 text-muted-foreground">
            {capabilities.slice(0, 3).map((line) => (
              <li key={line} className="flex gap-2"><span aria-hidden className="text-primary">•</span><span>{line}</span></li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
