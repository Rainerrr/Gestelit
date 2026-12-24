"use client";

import { useReportChat } from "@/components/ai/report-chat";

import { singleOrderReadiness } from "./material-check";
import { singleOpenRequest } from "./purchase-check";
import { AssistantReview } from "./assistant-review";
import { AssistantSignal, SheetContours } from "./assistant-signal";
import { GestelitLogo } from "@/components/brand/gestelit-logo";
import "./assistant-sheet.css";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Bookmark, History, Brain, ArrowRight, ChartColumn, ChevronDown, ClipboardList, FileDown, Layers3, Maximize2, MessageSquare, Minimize2, Plus, ShoppingCart, Table2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { usePortal } from "@/contexts/PortalContext";
import { activeNavKey, titleForPath } from "@/lib/nav/app-nav";
import { currentScreenFilters, mergeScreenContext } from "@/lib/ai/screen-context";
import { chipsForScreen, searchFromFilters, stageLabel, urgentFromDigest } from "@/lib/ai/screen-registry";
import { dismissNudge, isNudgeDismissed, nudgeForScreen } from "@/lib/ai/nudges";
import { tokens, kit } from "@/components/kit/tokens";
import { getAssistantScreenContext, useCurrentScreenContext, type ScreenDigest } from "@/components/ai/use-assistant-screen-context";
import { sendChat, failureCopy, loadConversation } from "@/components/ai/assistant-transport";
import { AssistantThread } from "@/components/ai/assistant-thread";
import { AssistantComposer, type ComposerHandle } from "@/components/ai/assistant-composer";
import { AssistantHistory } from "@/components/ai/assistant-history";
import { AssistantSaved } from "@/components/ai/assistant-saved";
import { AssistantMemory } from "@/components/ai/assistant-memory";
import { AiTableArtifacts } from "@/components/ai/table-artifact";
import { ChartArtifactView } from "@/components/ai/viz/chart-artifact";
import { Welcome, type WelcomeExample } from "@/components/ai/assistant-states";
import { AssistantLauncher } from "@/components/ai/assistant-launcher";
import { useFocusTrap } from "@/components/ai/use-focus-trap";
import type { AiChartArtifact } from "@/lib/ai/charts/types";
import { compactHebrewDates, hebrewDate } from "@/lib/format/hebrew";
import { ASK_LIMIT_MS } from "@/components/ai/ask-progress";
import type { AiTableArtifact } from "@/lib/ai/tables/types";
import type { AskInput, AssistantConversation, AssistantStreamEvent, StageLine } from "@/components/ai/assistant-types";

/**
 * ✦ שאלו, the one assistant (admin spec §4.1–4.3, owner feedback 10 Dec 2026). Desktop: a side sheet at the end
 * (left) edge that pushes the content (420px, resizable 360–560, remembered per user). Phone: a bottom sheet.
 * Entry points: the floating ✦ button (AssistantDockLauncher; on the phone the centre ✦ tab), the top-bar field
 * and button, Ctrl/⌘ J, AskChips, and the URL `?ask=1&askq=…` (opens and sends; linkable, survives refresh). The
 * question has its own param so a page's own `?q=` filter is never sent or cleared. On /sales/* (admin) the URL is
 * left to the sales ask sheet (`?ask=1`). Conversation and open state are remembered per page context.
 *
 * API for pages and kit:  const dock = useAssistantDock();
 *   dock.ask({ prompt, label }, scope?)   send (the thread shows `label`)
 *   dock.open({ prefill? })                open with the composer prefilled ("טבלה של … לפי …")
 *   dock.close() · dock.toggle() · dock.isOpen · dock.width
 * Legacy: window event "gestelit:admin-ai-open" {detail: {prompt}} still sends (pages not yet migrated).
 */

type DockTab = "chat" | "history" | "saved" | "memory";

export type AssistantDockApi = {
  isOpen: boolean;
  width: number;
  open: (options?: { prefill?: string; tab?: DockTab }) => void;
  close: () => void;
  toggle: () => void;
  ask: (input: AskInput, scope?: Record<string, unknown>) => void;
  /** The viewer can ask here (the provider is mounted and enabled for the role). */
  available?: boolean;
};

/** The dock's question param (`?ask=1&askq=…`). Never `q`: that is the page's own search filter. */
export const DOCK_QUESTION_PARAM = "askq";
/** On /sales/* the sales ask sheet owns `?ask=1`; the portal dock there opens from ✦ only, without the URL. */
const dockOwnsUrl = (pathname: string | null) => !(pathname === "/sales" || pathname?.startsWith("/sales/"));

const NOOP_API: AssistantDockApi = { isOpen: false, width: 0, open: () => undefined, close: () => undefined, toggle: () => undefined, ask: () => undefined };

type DockState = {
  conversation: AssistantConversation;
  /** The page context (nav key) the current conversation belongs to. */
  screenKey: string;
  /** Every page's conversation (owner feedback 10 Dec: remembered per page context). */
  conversations: Record<string, AssistantConversation>;
  busy: boolean;
  startedAt: number | null;
  stages: StageLine[];
  liveTables: AiTableArtifact[];
  liveCharts: AiChartArtifact[];
  error: { code: string; input: AskInput } | null;
  tab: DockTab;
  prefill: string | null;
};

type DockContextValue = AssistantDockApi & {
  state: DockState;
  title: string;
  setTab: (tab: DockTab) => void;
  newChat: () => void;
  stop: () => void;
  retry: () => void;
  openConversation: (id: string) => void;
  setWidth: (width: number) => void;
  clearPrefill: () => void;
};

const DockContext = createContext<DockContextValue | null>(null);

/** The dock API; a no-op outside the portal shell (e.g. on /sales, where the sales ask sheet owns ✦). */
export function useAssistantDock(): AssistantDockApi {
  return useContext(DockContext) ?? NOOP_API;
}

const freshConversation = (): AssistantConversation => ({ id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, label: "שיחה חדשה", messages: [] });

/** The page context of a path: its nav item ("purchasing"), else the path itself. */
export const pageContextKey = (pathname: string) => activeNavKey(pathname) ?? pathname;

/**
 * Survives remounts (moving between /admin and /purchasing remounts the shell). Per user. A question still running
 * when the shell unmounts is not aborted: it is handed over here (`pending`), the next shell opens the dock on it
 * with the same timer, and the answer lands in that page's conversation when it arrives (`handoffListeners`).
 */
type Remembered = { conversations: Record<string, AssistantConversation>; tab: DockTab } & {
  pending?: { controller: AbortController; startedAt: number; input: AskInput; stages: StageLine[]; screenKey: string } | null;
};
const memory = new Map<string, Remembered>();
const handoffListeners = new Set<(userKey: string) => void>();
const notifyHandoff = (userKey: string) => handoffListeners.forEach((listener) => listener(userKey));

const WIDTH_KEY = "gestelit:dock:width";
export const DOCK_MIN = 360;
export const DOCK_MAX = 560;
export const DOCK_DEFAULT = 420;

const readWidth = (userKey: string) => {
  try {
    const value = Number(window.localStorage.getItem(`${WIDTH_KEY}:${userKey}`));
    return Number.isFinite(value) && value >= DOCK_MIN && value <= DOCK_MAX ? value : DOCK_DEFAULT;
  } catch {
    return DOCK_DEFAULT;
  }
};
const writeWidth = (userKey: string, width: number) => {
  try {
    window.localStorage.setItem(`${WIDTH_KEY}:${userKey}`, String(width));
  } catch {
    // Storage blocked: the width holds for this page view.
  }
};

/** Open or closed, per page context, for this tab of the browser (sessionStorage, try/catch). */
const OPEN_KEY = "gestelit:ask:open";
const readOpen = (userKey: string, page: string) => {
  try {
    return window.sessionStorage.getItem(`${OPEN_KEY}:${userKey}:${page}`) === "1";
  } catch {
    return false;
  }
};
const writeOpen = (userKey: string, page: string, value: boolean) => {
  try {
    if (value) window.sessionStorage.setItem(`${OPEN_KEY}:${userKey}:${page}`, "1");
    else window.sessionStorage.removeItem(`${OPEN_KEY}:${userKey}:${page}`);
  } catch {
    // Storage blocked: the panel stays as it is on this page view.
  }
};

/** Mounted once by the portal AppShell (inside Suspense: it reads the URL). */
export function AssistantDockProvider({ children, enabled = true }: { children: ReactNode; enabled?: boolean }) {
  const pathname = usePathname() || "/admin";
  const searchParams = useSearchParams();
  const router = useRouter();
  const { user } = usePortal();
  const userKey = `${user?.id ?? "anon"}:${user?.portal_role ?? ""}:${user?.session_version ?? ""}`;
  const remembered = memory.get(userKey);
  const pageKey = pageContextKey(pathname);

  const [open, setOpen] = useState(() => Boolean(remembered?.pending));
  const [width, setWidthState] = useState(DOCK_DEFAULT);
  const [state, setState] = useState<DockState>(() => {
    const screenKey = remembered?.pending?.screenKey ?? pageKey;
    const conversations = remembered?.conversations ?? {};
    return {
      conversation: conversations[screenKey] ?? freshConversation(),
      screenKey,
      conversations,
      busy: Boolean(remembered?.pending),
      startedAt: remembered?.pending?.startedAt ?? null,
      stages: remembered?.pending?.stages ?? [],
      liveTables: [],
      liveCharts: [],
      error: null,
      tab: remembered?.tab ?? "chat",
      prefill: null,
    };
  });
  const busyRef = useRef(Boolean(remembered?.pending));
  const mounted = useRef(true);
  const active = useRef<{ controller: AbortController; epoch: number; input: AskInput } | null>(null);
  const epoch = useRef(0);
  const stateRef = useRef(state);
  stateRef.current = state;
  const title = titleForPath(pathname);

  // Another page: its own conversation (a running question finishes on the page it was asked on first).
  if (!state.busy && state.screenKey !== pageKey) {
    const conversations = { ...state.conversations, [state.screenKey]: state.conversation };
    setState({ ...state, screenKey: pageKey, conversations, conversation: conversations[pageKey] ?? freshConversation(), error: null, liveTables: [], liveCharts: [], tab: state.tab === "chat" ? "chat" : state.tab });
  }

  useEffect(() => {
    setWidthState(readWidth(userKey));
  }, [userKey]);

  useEffect(() => {
    const previous = memory.get(userKey);
    memory.set(userKey, { conversations: { ...state.conversations, [state.screenKey]: state.conversation }, tab: state.tab, pending: previous?.pending ?? null });
  }, [userKey, state.conversation, state.conversations, state.screenKey, state.tab]);

  // A question handed over by the previous shell: its answer (or failure) arrives through memory.
  useEffect(() => {
    const listener = (key: string) => {
      if (key !== userKey) return;
      const next = memory.get(key);
      if (!next || next.pending) return;
      busyRef.current = false;
      setState((previous) => ({ ...previous, conversations: next.conversations, conversation: next.conversations[previous.screenKey] ?? previous.conversation, busy: false, startedAt: null, stages: [], liveTables: [], liveCharts: [] }));
    };
    handoffListeners.add(listener);
    return () => {
      handoffListeners.delete(listener);
    };
  }, [userKey]);

  // Unmount (another portal section): hand the running question over instead of aborting it.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const running = active.current;
      if (!running) return;
      const current = stateRef.current;
      memory.set(userKey, {
        conversations: { ...current.conversations, [current.screenKey]: current.conversation },
        tab: current.tab,
        pending: { controller: running.controller, startedAt: current.startedAt ?? Date.now(), input: running.input, stages: current.stages, screenKey: current.screenKey },
      });
    };
  }, [userKey]);

  /* ---------- URL: ?ask=1 opens, &askq= sends once ---------- */
  const replaceParams = useCallback((mutate: (params: URLSearchParams) => void) => {
    const next = new URLSearchParams(window.location.search);
    mutate(next);
    const query = next.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }, [pathname, router]);

  const setUrlOpen = useCallback((value: boolean) => {
    if (!dockOwnsUrl(pathname)) return;
    const has = new URLSearchParams(window.location.search).get("ask") === "1";
    if (value === has) return;
    replaceParams((params) => {
      if (value) params.set("ask", "1");
      else {
        params.delete("ask");
        params.delete(DOCK_QUESTION_PARAM);
      }
    });
  }, [replaceParams, pathname]);

  const setOpenFor = useCallback((value: boolean) => {
    setOpen(value);
    writeOpen(userKey, pageContextKey(window.location.pathname), value);
  }, [userKey]);

  /* ---------- Ask ---------- */
  const ask = useCallback(async (input: AskInput, scope?: Record<string, unknown>) => {
    const prompt = input.prompt.trim();
    if (!enabled || !prompt || busyRef.current) return;
    busyRef.current = true;
    setOpenFor(true);
    setUrlOpen(true);
    const controller = new AbortController();
    const requestEpoch = ++epoch.current;
    active.current = { controller, epoch: requestEpoch, input };
    let timedOut = false;
    const timeout = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, ASK_LIMIT_MS);
    const conversation = stateRef.current.conversation;
    const askedOn = stateRef.current.screenKey;
    const stages: StageLine[] = [];
    setState((previous) => ({
      ...previous,
      tab: "chat",
      busy: true,
      startedAt: Date.now(),
      stages: [],
      liveTables: [],
      liveCharts: [],
      error: null,
      conversation: {
        ...previous.conversation,
        label: previous.conversation.messages.length ? previous.conversation.label : (input.label ?? prompt).slice(0, 60),
        screen: previous.conversation.screen ?? title,
        messages: [...previous.conversation.messages, { role: "user", content: prompt, label: input.label }],
      },
    }));

    const onEvent = (event: AssistantStreamEvent) => {
      if (requestEpoch !== epoch.current) return;
      if (event.type === "stage") stages.push({ tool: event.tool, label: event.label || stageLabel(event.tool) });
      else if (event.type === "stage_done") {
        const stage = [...stages].reverse().find((item) => item.tool === event.tool && !item.done);
        if (stage) Object.assign(stage, { done: true, rows: event.rows ?? null });
      } else if (event.type === "stage_failed") {
        const stage = [...stages].reverse().find((item) => item.tool === event.tool && !item.done);
        if (stage) Object.assign(stage, { done: true, failed: true });
        else stages.push({ tool: event.tool, label: event.label ?? stageLabel(event.tool), done: true, failed: true });
      }
      setState((previous) => ({
        ...previous,
        stages: [...stages],
        // The server sends the tables the answer shows so far (one per answer): replace, never pile up.
        liveTables: event.type === "table" ? (event.tables?.length ? event.tables : [...previous.liveTables.filter((table) => table.id !== event.artifact.id), event.artifact]) : previous.liveTables,
        liveCharts: event.type === "chart" ? (event.charts?.length ? event.charts : [...previous.liveCharts, event.chart]) : previous.liveCharts,
      }));
    };

    try {
      const pathContext = getAssistantScreenContext(pathname);
      const context = mergeScreenContext(
        { pathname, routeLabel: title, screen: title, ...(scope ? { selectedEntity: scope } : {}) },
        pathContext as Record<string, unknown>,
        currentScreenFilters(),
      );
      // The new contract keys (counts, table, selection) ride along; lib/ai/screen-context.ts (P7) admits them.
      const fullContext = { ...context, counts: pathContext.counts, table: pathContext.table, selection: pathContext.selection, title };
      const answer = await sendChat({ message: prompt, label: input.label, sessionId: conversation.sessionId, context: fullContext, signal: controller.signal, onEvent });
      const reply = { role: "assistant" as const, content: answer.answer, answer, stages: stages.length ? [...stages] : undefined, at: Date.now() };
      if (!mounted.current) {
        // The shell moved on: put the answer into the remembered conversation for the next shell.
        const handed = memory.get(userKey);
        if (!controller.signal.aborted && handed?.pending?.controller === controller) {
          const base = handed.conversations[askedOn] ?? conversation;
          memory.set(userKey, {
            ...handed,
            pending: null,
            conversations: { ...handed.conversations, [askedOn]: { ...base, sessionId: answer.sessionId ?? base.sessionId, messages: [...base.messages, reply] } },
          });
          notifyHandoff(userKey);
        }
        return;
      }
      if (requestEpoch !== epoch.current || controller.signal.aborted) return;
      setState((previous) => ({
        ...previous,
        conversation: {
          ...previous.conversation,
          sessionId: answer.sessionId ?? previous.conversation.sessionId,
          messages: [...previous.conversation.messages, reply],
        },
      }));
    } catch (failure) {
      if (!mounted.current) {
        const handed = memory.get(userKey);
        if (handed?.pending?.controller === controller) {
          memory.set(userKey, { ...handed, pending: null });
          notifyHandoff(userKey);
        }
        return;
      }
      if (requestEpoch !== epoch.current) return;
      const code = controller.signal.aborted ? (timedOut ? "CHAT_TIMEOUT" : "CHAT_CANCELLED") : failure instanceof Error ? failure.message : "REQUEST_FAILED";
      setState((previous) => ({
        ...previous,
        error: { code, input },
        // Tables and charts that streamed in before a timeout stay visible (spec §4.8).
        conversation: previous.liveTables.length || previous.liveCharts.length
          ? { ...previous.conversation, messages: [...previous.conversation.messages, { role: "assistant", content: "", answer: { answer: "", tables: previous.liveTables, charts: previous.liveCharts }, stages: [...stages] }] }
          : previous.conversation,
      }));
    } finally {
      window.clearTimeout(timeout);
      if (requestEpoch === epoch.current) {
        active.current = null;
        busyRef.current = false;
        setState((previous) => ({ ...previous, busy: false, startedAt: null, liveTables: [], liveCharts: [] }));
      }
    }
  }, [enabled, pathname, setUrlOpen, setOpenFor, title, userKey]);

  const stop = useCallback(() => {
    const pending = active.current;
    if (!pending) {
      // A question handed over from the previous shell.
      const handed = memory.get(userKey)?.pending;
      if (!handed) return;
      handed.controller.abort();
      memory.set(userKey, { ...memory.get(userKey)!, pending: null });
      busyRef.current = false;
      setState((previous) => ({ ...previous, busy: false, startedAt: null, liveTables: [], liveCharts: [], error: { code: "CHAT_CANCELLED", input: handed.input } }));
      return;
    }
    epoch.current += 1;
    pending.controller.abort();
    active.current = null;
    busyRef.current = false;
    setState((previous) => ({ ...previous, busy: false, startedAt: null, liveTables: [], liveCharts: [], error: { code: "CHAT_CANCELLED", input: pending.input } }));
  }, [userKey]);

  const retry = useCallback(() => {
    const failed = stateRef.current.error?.input;
    if (!failed) return;
    // Drop the failed user turn so the retry does not repeat it.
    setState((previous) => {
      const messages = [...previous.conversation.messages];
      if (messages.at(-1)?.role === "user") messages.pop();
      return { ...previous, error: null, conversation: { ...previous.conversation, messages } };
    });
    setTimeout(() => void ask(failed), 0);
  }, [ask]);

  const openDock = useCallback((options?: { prefill?: string; tab?: DockTab }) => {
    if (!enabled) return;
    setOpenFor(true);
    setUrlOpen(true);
    setState((previous) => ({ ...previous, tab: options?.tab ?? (options?.prefill !== undefined ? "chat" : previous.tab), prefill: options?.prefill ?? previous.prefill }));
  }, [enabled, setUrlOpen, setOpenFor]);

  const close = useCallback(() => {
    setOpenFor(false);
    setUrlOpen(false);
  }, [setUrlOpen, setOpenFor]);

  const toggle = useCallback(() => {
    if (open) close();
    else openDock();
  }, [open, close, openDock]);

  const newChat = useCallback(() => {
    if (busyRef.current) return;
    setState((previous) => ({ ...previous, conversation: freshConversation(), error: null, tab: "chat" }));
  }, []);

  const openConversation = useCallback((id: string) => {
    if (busyRef.current) return;
    loadConversation(id)
      .then((conversation) => setState((previous) => ({ ...previous, conversation, tab: "chat", error: null })))
      .catch(() => setState((previous) => ({ ...previous, tab: "chat", error: { code: "REQUEST_FAILED", input: { prompt: "" } } })));
  }, []);

  const setWidth = useCallback((value: number) => {
    const clamped = Math.round(Math.min(DOCK_MAX, Math.max(DOCK_MIN, value)));
    setWidthState(clamped);
    writeWidth(userKey, clamped);
  }, [userKey]);

  const setTab = useCallback((tab: DockTab) => setState((previous) => ({ ...previous, tab })), []);
  const clearPrefill = useCallback(() => setState((previous) => ({ ...previous, prefill: null })), []);

  // URL → state. An `askq` is sent once, then removed (ask=1 stays, so refresh keeps the dock open, not re-asks).
  const ownsUrl = dockOwnsUrl(pathname);
  const askParam = ownsUrl ? searchParams?.get("ask") : null;
  const qParam = ownsUrl ? searchParams?.get(DOCK_QUESTION_PARAM) : null;
  const handledQ = useRef<string | null>(null);
  const askRef = useRef(ask);
  const replaceRef = useRef(replaceParams);
  useEffect(() => {
    askRef.current = ask;
    replaceRef.current = replaceParams;
  });
  // ?ask=1 opens. Moving to another page restores that page's own open state (remembered per page context); a
  // question still running keeps the panel open on its answer.
  const previousAsk = useRef<{ ask: string | null; path: string } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const before = previousAsk.current;
    previousAsk.current = { ask: askParam ?? null, path: pathname };
    if (!before && askParam !== "1") {
      // First mount (a fresh load, or the shell remounting between portal sections): this page's remembered state.
      if (readOpen(userKey, pageContextKey(pathname))) {
        setOpen(true);
        setUrlOpen(true);
      }
    } else if (askParam === "1" && (before?.ask !== "1" || before.path !== pathname)) setOpenFor(true);
    else if (askParam !== "1" && before?.ask === "1" && before.path === pathname) setOpenFor(false);
    else if (before && before.path !== pathname && askParam !== "1" && !busyRef.current) {
      const remembered = readOpen(userKey, pageContextKey(pathname));
      setOpen(remembered);
      if (remembered) setUrlOpen(true);
    }
  }, [enabled, askParam, pathname, setOpenFor, setUrlOpen, userKey]);
  useEffect(() => {
    if (!enabled || askParam !== "1" || !qParam || handledQ.current === qParam) return;
    handledQ.current = qParam;
    void askRef.current({ prompt: qParam });
    replaceRef.current((params) => params.delete(DOCK_QUESTION_PARAM));
  }, [enabled, askParam, qParam]);

  // Ctrl/⌘ J toggles. Legacy pages dispatch "gestelit:admin-ai-open".
  useEffect(() => {
    if (!enabled) return;
    const onKey = (event: KeyboardEvent) => {
      if ((event.key === "j" || event.key === "J") && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        toggle();
      }
    };
    const onLegacy = (event: Event) => {
      const prompt = (event as CustomEvent<{ prompt?: string; label?: string }>).detail?.prompt;
      if (prompt) void ask({ prompt, label: (event as CustomEvent<{ label?: string }>).detail?.label });
      else openDock();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("gestelit:admin-ai-open", onLegacy);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("gestelit:admin-ai-open", onLegacy);
    };
  }, [enabled, toggle, ask, openDock]);

  const value = useMemo<DockContextValue>(() => ({
    isOpen: enabled && open,
    available: enabled,
    width,
    open: openDock,
    close,
    toggle,
    ask: (input, scope) => void ask(input, scope),
    state,
    title,
    setTab,
    newChat,
    stop,
    retry,
    openConversation,
    setWidth,
    clearPrefill,
  }), [enabled, open, width, openDock, close, toggle, ask, state, title, setTab, newChat, stop, retry, openConversation, setWidth, clearPrefill]);

  return <DockContext.Provider value={value}>{children}</DockContext.Provider>;
}

/* ---------- The panel ---------- */

const TABS: { id: DockTab; label: string; icon: typeof Bookmark }[] = [
  { id: "chat", icon: MessageSquare, label: "שיחה" },
  { id: "history", icon: History, label: "היסטוריה" },
  { id: "saved", icon: Bookmark, label: "שמורים" },
  { id: "memory", icon: Brain, label: "זיכרון" },
];

/** The dock header line with each date range ("4.12–10.12.2026") in its own LTR isolate, so it never reads backwards. */
function HeaderScope({ text }: { text: string }) {
  const parts = text.replace(/\s*·\s*$/, "").split(/(\d{1,2}\.\d{1,2}(?:\.\d{4})?–\u2060?\d{1,2}\.\d{1,2}(?:\.\d{4})?)/g);
  return <>{parts.map((part, index) => (index % 2 ? <bdi key={index} dir="ltr" className="whitespace-nowrap">{part}</bdi> : part))}</>;
}

/** "עבודות · באיחור · 3": the nav label + the page's filters + its row count. Never a slug or "מסך ניהול". */
function useHeaderContext(title: string, pathname: string, answerScope: string | null) {
  const context = useCurrentScreenContext(pathname);
  if (answerScope) return answerScope;
  const published = (context.filters as Record<string, string> | undefined) ?? {};
  if (pathname === "/admin" && published["נושא"]) {
    return [title, published["נושא"], published["נושא"] === "הכנסות" ? published["תקופת הדוח"] : "נכון לעכשיו"].join(" · ");
  }
  // The page search leads ("רכש · קרטון · …"), then the other filters.
  const search = searchFromFilters(published);
  const others = Object.values(published).filter((value) => Boolean(value) && value !== search);
  // Period labels often arrive with the two exact ISO boundaries. Never show just one endpoint.
  const boundaries = others.filter((value) => /^\d{4}-\d{2}-\d{2}$/.test(value));
  const labels = others.filter((value) => !boundaries.includes(value));
  if (boundaries.length === 2) {
    const [from, to] = boundaries.sort();
    labels.push(hebrewDate(from) + " עד " + hebrewDate(to));
  } else labels.push(...boundaries.map((value) => hebrewDate(value)));
  const filters = [...(search ? [search] : []), ...labels].slice(0, 2);
  return [title || "כל הנתונים", ...filters, countPhrase(context)].filter(Boolean).join(" · ");
}

/** Exception counts first ("6 באיחור"), else the rows on screen ("18 שורות"). A count never stands without a noun. */
const COUNT_NOUNS: Array<[string, string]> = [
  ["notSynced", "לא נשלחו"], ["late", "באיחור"], ["overdue", "באיחור"], ["flagged", "לבדיקה"], ["toCheck", "לבדיקה"], ["dueToday", "להיום"],
  ["missingUnit", "ללא יחידה"], ["newComplaints", "חדשות"], ["open", "פתוחות"], ["toRelease", "לשחרור"],
];
function countPhrase(context: { counts?: unknown; table?: { rowCount?: number } }) {
  const counts = (context.counts as Record<string, number> | undefined) ?? {};
  for (const [key, noun] of COUNT_NOUNS) {
    const value = counts[key];
    if (typeof value === "number" && value > 0) return `${value.toLocaleString("he-IL")} ${noun}`;
  }
  const rows = context.table?.rowCount ?? counts.rows;
  return typeof rows === "number" && rows > 0 ? `${rows.toLocaleString("he-IL")} שורות` : null;
}

const DISCOVERY_KEY = "gestelit:dock:seen";

/** Questions that work on any page for the role, used when the page offers fewer than three of its own. */
const ROLE_EXAMPLES: Record<string, string[]> = {
  admin: ["מי 10 הלקוחות הגדולים השנה?", "מכירות החודש מול חודש שעבר", "הוצאות רכש לפי חודש השנה, עם גרף"],
  purchasing: ["הוצאה לפי ספק השנה, עם גרף", "מתי קנינו למינציה לאחרונה ומאיזה ספק?", "רכש למינציה לפי חודש, עם גרף"],
};

/** "What I can do here" in three lines, named after the page (first open of a page only). */
function capabilitiesFor(title: string, screenKey: string | null): string[] {
  if (screenKey === "complaints") return [];
  return [
    `לענות על שאלות על ${title || "המסך הזה"} ועל כל העסק, בתשובה קצרה`,
    "להציג גרף, מדדים או טבלה, עם הורדה לאקסל",
    "לזכור העדפות שלך (למשל: תמיד שורת סיכום)",
  ];
}

/**
 * The page's one proactive suggestion (lib/ai/nudges.ts: computed from the live counts, past a threshold, never an
 * LLM call), unless the viewer dismissed it today. The launcher shows it as a dot; the welcome shows it first.
 */
export function useAssistantSuggestion() {
  const dock = useContext(DockContext);
  const pathname = usePathname() || "/admin";
  const { user } = usePortal();
  const context = useCurrentScreenContext(pathname);
  // Bumped on dismiss so the suggestion disappears at once.
  const [, setDismissed] = useState(0);
  const role = user?.portal_role;
  const screenKey = activeNavKey(pathname);
  if (!dock?.available || !role || !screenKey) return null;
  const nudge = nudgeForScreen(screenKey, {
    role,
    counts: (context.counts as Record<string, number> | undefined) ?? {},
    filters: (context.filters as Record<string, string> | undefined) ?? {},
  });
  const viewer = user?.id ?? "anon";
  if (!nudge || isNudgeDismissed(nudge, viewer)) return null;
  return {
    nudge,
    ask: () => dock.ask({ prompt: nudge.prompt, label: nudge.label }),
    dismiss: () => {
      dismissNudge(nudge, viewer);
      setDismissed((value) => value + 1);
    },
  };
}

/**
 * The floating ✦ button of the portal shell (desktop; on the phone the centre ✦ tab is the same entry and carries
 * the suggestion dot). Hidden while the panel is open.
 */
export function AssistantDockLauncher() {
  const dock = useContext(DockContext);
  const suggestion = useAssistantSuggestion();
  if (!dock?.available) return null;
  return (
    <AssistantLauncher
      open={dock.isOpen}
      onOpen={() => dock.open({ tab: "chat" })}
      suggestion={suggestion?.nudge.text ?? null}
      onSuggestion={suggestion?.ask}
      onDismiss={suggestion?.dismiss}
      shortcut={typeof navigator !== "undefined" && /Mac/i.test(navigator.platform) ? "⌘J" : "Ctrl J"}
    />
  );
}

/**
 * The panel. `variant="docked"` (desktop: a side sheet at the end edge that pushes the page, so it never covers
 * data) or `"sheet"` (phone: a bottom sheet over a scrim). Esc closes; Tab stays inside while it is open.
 */
export function AssistantDock({ variant }: { variant: "docked" | "sheet" }) {
  const dock = useContext(DockContext);
  const pathname = usePathname() || "/admin";
  const { user } = usePortal();
  const composer = useRef<ComposerHandle>(null);
  const panelRef = useRef<HTMLElement>(null);
  const resizing = useRef<{ startX: number; startWidth: number } | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [tabsOpen, setTabsOpen] = useState(false);
  const [pathOpen, setPathOpen] = useState(false);
  const pathButton = useRef<HTMLButtonElement>(null);
  const [readingIndex, setReadingIndex] = useState<number>();
  const focused = variant === "docked" && expanded;
  const [seenNote, setSeenNote] = useState(false);
  // A digest chip ("מה השתנה מאתמול") shows the page's own list here, with no model call (§4.4).
  const [digestKey, setDigestKey] = useState<string | null>(null);
  const state = dock?.state;
  const lastScope = state?.conversation.messages.filter((turn) => turn.role === "assistant").at(-1)?.answer?.scope?.label ?? null;
  const currentScope = readingIndex != null && state?.tab === "chat"
    ? state.conversation.messages[readingIndex]?.answer?.scope?.label : null;
  const headerContext = useHeaderContext(dock?.title ?? "", pathname, currentScope ?? lastScope);
  const screenKey = activeNavKey(pathname);
  const role = user?.portal_role ?? "admin";
  const liveContext = useCurrentScreenContext(pathname);
  const suggestion = useAssistantSuggestion();
  useFocusTrap(panelRef, Boolean(dock?.isOpen), { focusComposer: variant === "docked" });

  const [review, setReview] = useState(false);
  useEffect(() => {
    if (!dock?.isOpen || state?.tab !== "chat") return;
    const log = panelRef.current?.querySelector<HTMLElement>('[role="log"]');
    if (!log) return;
    const results = Array.from(log.querySelectorAll<HTMLElement>("[data-answer-index]"));
    const trackReading = () => {
      const top = log.scrollTop + log.clientHeight / 3;
      const current = results.findLast(result => result.offsetTop <= top) ?? results[0];
      setReadingIndex(current ? Number(current.dataset.answerIndex) : undefined);
    };
    const frame = requestAnimationFrame(trackReading);
    log.addEventListener("scroll", trackReading, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      log.removeEventListener("scroll", trackReading);
    };
  }, [dock?.isOpen, focused, state?.conversation.messages, state?.tab]);
  const reportChat = useReportChat(dock?.isOpen && state?.tab === "chat" ? user?.id ?? null : null);
  const handleSend = (text: string) => {
    if (!reportChat.begin(text)) dock?.ask({ prompt: text });
  };

  // Prefill ("טבלה של … לפי …"): the cursor goes into the first gap.
  useEffect(() => {
    if (!dock?.isOpen || state?.prefill == null) return;
    const text = state.prefill;
    const gap = text.indexOf("…");
    composer.current?.setText(text, gap >= 0 ? gap : undefined);
    dock.clearPrefill();
  }, [dock, state?.prefill]);

  // First open on a screen: "what I can do here", remembered per user per screen.
  useEffect(() => {
    if (!dock?.isOpen || !screenKey) return;
    const key = `${DISCOVERY_KEY}:${user?.id ?? "anon"}:${screenKey}`;
    try {
      if (window.localStorage.getItem(key)) return;
      window.localStorage.setItem(key, "1");
    } catch {
      // ignore
    }
    queueMicrotask(() => setSeenNote(true));
  }, [dock?.isOpen, screenKey, user?.id]);

  useEffect(() => {
    if (dock?.isOpen && (variant === "sheet" || focused)) {
      const previous = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      return () => {
        document.body.style.overflow = previous;
      };
    }
  }, [dock?.isOpen, variant, focused]);

  useEffect(() => {
    if (!dock?.isOpen) {
      queueMicrotask(() => {
        setExpanded(false);
        setReview(false);
        setPathOpen(false);
        setDigestKey(null);
      });
    }
  }, [dock?.isOpen]);

  if (!dock || !dock.isOpen || !state) return null;

  const liveFilters = (liveContext.filters as Record<string, string> | undefined) ?? {};
  const digests = (liveContext.digests as Record<string, ScreenDigest> | undefined) ?? {};
  const openDigest = digestKey ? digests[digestKey] ?? null : null;
  const chips = chipsForScreen(screenKey, {
    role,
    counts: (liveContext.counts as Record<string, number> | undefined) ?? {},
    filters: liveFilters,
    digests: Object.keys(digests).filter((key) => digests[key]?.lines?.length),
    q: searchFromFilters(liveFilters) || (typeof liveContext.search === "string" ? liveContext.search : null),
  }).slice(0, 4);

  const onResizeStart = (event: ReactPointerEvent<HTMLDivElement>) => {
    resizing.current = { startX: event.clientX, startWidth: dock.width };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onResizeMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!resizing.current) return;
    // The dock sits on the left; its handle is on its right edge: dragging right widens it.
    dock.setWidth(resizing.current.startWidth + (event.clientX - resizing.current.startX));
  };
  const onResizeEnd = () => {
    resizing.current = null;
  };

  // "⤓" chips export the screen's own table at once (no AI): they press the page's export button. Only a page with
  // no export of its own sends the request to the model.
  const handleChip = (chip: WelcomeExample & { digest?: string }) => {
    if (chip.kind === "digest") {
      setDigestKey(chip.digest ?? null);
      return;
    }
    if (chip.kind === "export") {
      const pageExport = document.querySelector<HTMLElement>("[data-page-export] button:not([disabled]), [data-page-export] a[href]");
      if (pageExport) {
        pageExport.click();
        return;
      }
    }
    dock.ask({ prompt: chip.prompt || chip.label, label: chip.label });
  };

  const digestView = openDigest ? (
    <div className="space-y-2">
      <p className="text-[13px] font-semibold">{openDigest.title}</p>
      <ul className="divide-y divide-border rounded-lg border bg-card">
        {openDigest.lines.slice(0, 5).map((line, index) => (
          <li key={line.key ?? index} className="px-3 py-2 text-[13px]">
            {line.href ? (
              <Link href={line.href} className={cn("hover:underline", line.tone === "late" ? "text-late" : line.tone === "due" ? "text-due" : "text-foreground", tokens.focusRing)}>{line.text}</Link>
            ) : (
              <span className={line.tone === "late" ? "text-late" : line.tone === "due" ? "text-due" : undefined}>{line.text}</span>
            )}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => {
            const urgent = urgentFromDigest(openDigest.title, openDigest.lines);
            setDigestKey(null);
            dock.ask(urgent);
          }}
          className={cn(kit.askChip, tokens.focusRing)}
        >
          <span aria-hidden className="text-primary">←</span>
          מה מזה דחוף?
        </button>
        <button type="button" onClick={() => setDigestKey(null)} className={cn("h-8 rounded-md px-2 text-[13px] text-muted-foreground hover:bg-sunken", tokens.focusRing)}>חזרה</button>
      </div>
    </div>
  ) : null;

  // Three page-aware questions: the page's live chips first (never the one already shown as the suggestion), then
  // questions that work for the role anywhere.
  const pageExamples: Array<WelcomeExample & { digest?: string }> = chips
    // The suggestion is already first: drop the chip that asks the same thing in other words.
    .filter((chip) => chip.kind !== "export" && !(suggestion && (chip.prompt === suggestion.nudge.prompt || chip.label.startsWith(suggestion.nudge.label) || suggestion.nudge.label.startsWith(chip.label))))
    .map((chip) => ({ label: chip.label, prompt: chip.prompt, kind: chip.kind, digest: chip.digest }));
  const fallback = screenKey === "complaints" ? [] : (ROLE_EXAMPLES[role] ?? []).filter((text) => !pageExamples.some((example) => example.label === text)).map((text) => ({ label: text, prompt: text }));
  const dashboardTopic = pathname === "/admin" ? liveFilters["נושא"] : undefined;
  const investigations = dashboardTopic === "הזמנות בבינה" ? [
    "באילו שלבים יש הכי הרבה איחורים בבינה?",
    "אילו הזמנות בבינה עדיין לא שוחררו לייצור?",
    "מה מיועד לאספקה היום ולמי?",
  ] : dashboardTopic === "גבייה" ? [
    "אילו לקוחות בפיגור של יותר מ־60 יום?", "אילו חשבוניות לפירעון השבוע?", "מה החוב המשוער לפי גיל החוב?",
  ] : dashboardTopic === "הכנסות" ? [
    "מי הלקוחות המובילים בתקופה שנבחרה?", "מה השתנה מול התקופה הקודמת?", "איך השתנו ההכנסות לפי נציג?",
  ] : [];
  const examples = [...investigations.map((label) => ({ label })), ...pageExamples, ...fallback].slice(0, 3);
  const firstName = user?.full_name?.split(/\s+/)[0] ?? "";

  const empty = digestView ?? (
    <Welcome
      greeting={firstName ? `שלום ${firstName}, מה תרצו לדעת?` : "מה תרצו לדעת?"}
      notice={screenKey === "complaints" ? "העוזר לא קורא תוכן פניות עובדים." : null}
      capabilities={seenNote ? capabilitiesFor(dock.title, screenKey) : null}
      examples={examples}
      suggestion={suggestion && !dashboardTopic ? { text: suggestion.nudge.text, onSelect: suggestion.ask } : null}
      onPick={handleChip}
    />
  );

  const live = state.liveCharts.length || state.liveTables.length ? (
    <div className="space-y-3">
      {state.liveCharts.map((chart) => <ChartArtifactView key={chart.id} chart={chart} table={state.liveTables.find((table) => table.id === chart.sourceTableId) ?? null} />)}
      <AiTableArtifacts tables={state.liveTables.filter((table) => !state.liveCharts.some((chart) => chart.sourceTableId === table.id))} />
    </div>
  ) : null;

  const handleClose = () => dock.close();
  const rows = liveContext.table?.rowCount ?? liveContext.counts?.rows;
  const selected = liveContext.selection ?? liveContext.table?.selection ?? [];
  const filters = Object.entries(liveFilters).filter(([name, value]) => {
    if (dashboardTopic && (name === "מדד בתרשים" || (name === "תקופת הדוח" && dashboardTopic !== "הכנסות"))) return false;
    return typeof value === "string" && value.trim();
  });
  const exportAction = chips.find((chip) => chip.kind === "export");
  const historySteps = state.tab === "chat" ? state.conversation.messages.flatMap((turn, index) => {
    if (turn.role !== "assistant") return [];
    const chart = turn.answer?.charts?.[0];
    const table = turn.answer?.tables?.[0];
    const title = chart?.title || table?.title || turn.answer?.headline || state.conversation.messages[index - 1]?.label || "תשובה בשיחה";
    const note = chart ? chart.type === "bar_list" ? chart.points.length + " קטגוריות" : "תרשים" : table
      ? table.totalRows === 1 ? "שורה אחת" : table.totalRows.toLocaleString("he-IL") + " שורות"
      : "תשובה";
    const icon = chart ? ChartColumn : !table ? MessageSquare
      : singleOrderReadiness(table) ? Layers3 : singleOpenRequest(table) ? ShoppingCart : Table2;
    return [{ index, title, note, icon }];
  }) : [];
  const activeStep = historySteps.find(step => step.index === readingIndex) ?? historySteps.at(-1);
  const lastResult = state.tab === "chat" && activeStep ? state.conversation.messages[activeStep.index]?.answer : undefined;
  const loneTable = lastResult?.tables?.length === 1 && !lastResult.charts?.length ? lastResult.tables[0] : undefined;
  const openRequest = loneTable && singleOpenRequest(loneTable);
  const inventory = loneTable && singleOrderReadiness(loneTable);
  const order = openRequest ?? inventory;
  // Re-use evidence only from the same work order and conversation.
  const earlierInventory = openRequest && activeStep ? state.conversation.messages.slice(0, activeStep.index).reverse().map(({ answer }) =>
    answer?.tables?.length === 1 && !answer.charts?.length ? singleOrderReadiness(answer.tables[0]) : undefined
  ).find(data => data?.id === openRequest.id) : undefined;
  const stepIndex = historySteps.findIndex(step => step === activeStep);
  const previousStep = historySteps[stepIndex - 1];
  function visitAnswer(index: number) {
    setPathOpen(false);
    const target = panelRef.current?.querySelector<HTMLElement>(`[data-answer-index="${index}"]`);
    target?.focus({ preventScroll: true });
    const question = target?.previousElementSibling;
    (question?.hasAttribute("data-thread-question") ? question : target)?.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  }
  const answerPath = historySteps.length > 0 ? (
        <nav aria-label="תחנות בשיחה" className="index-path">
          <h3 className="font-medium text-muted-foreground">בשיחה הזו</h3>
          {historySteps.map(({ title, index, note, icon: Icon }, i) => (
            <button type="button" key={index} aria-current={index === activeStep?.index ? "step" : undefined} onClick={() => visitAnswer(index)}>
              <span className="step-icon" aria-hidden><Icon size={16} /></span>
              <span>{title}<small>{i === historySteps.length - 1 ? "תשובה אחרונה · " : ""}{note}</small></span>
            </button>
          ))}
        </nav>
  ) : null;
  const contextPane = focused ? (
    <aside aria-label="הקשר השיחה" className="sheet-index">
      <div className="sheet-origin">
        <SheetContours />
        <GestelitLogo size="sm" />
        <p className="sheet-label">המסך שממנו התחלנו</p>
        <p className="mt-1 text-xl font-semibold">{dock.title}</p>
        {typeof rows === "number" ? <p className="mt-1 num"><bdi>{rows.toLocaleString("he-IL")}</bdi> שורות</p> : null}
      </div>
      {order ? (
        <div className="index-job">
          <h3><ClipboardList size={19} aria-hidden />פק״ע <bdi>{order.id}</bdi></h3>
          {earlierInventory ? <>
            <p>לפי בדיקת החומרים בשיחה</p>
            <dl>
              <div><dt>זמינים לפי אומדן</dt><dd>{earlierInventory.ready} מתוך {earlierInventory.required}</dd></div>
              <div><dt>בבקשת רכש</dt><dd>{earlierInventory.requested}</dd></div>
              <div><dt>חסרים או ללא אימות</dt><dd>{earlierInventory.unknown}</dd></div>
            </dl>
          </> : null}
          <Link href={"/admin/release?tab=all&q=" + order.id} onClick={dock.close}>חיפוש הפק״ע בבינה ←</Link>
        </div>
      ) : dashboardTopic === "הזמנות בבינה" && typeof liveContext.counts?.lateBinaOrders === "number" ? (
        <div className="index-totals">
          <h3 className="font-semibold">איחורים כרגע</h3>
          <Link href="/admin#production" onClick={dock.close} className="flex items-center justify-between gap-2 hover:text-primary">הזמנות בבינה<bdi className="num text-base font-semibold">{liveContext.counts.lateBinaOrders}</bdi></Link>
          <Link href="/admin/jobs?f=late" onClick={dock.close} className="flex items-center justify-between gap-2 hover:text-primary">עבודות ברצפת הייצור<bdi className="num text-base font-semibold">{liveContext.counts.late}</bdi></Link>
        </div>
      ) : null}
      {!order && filters.length ? (
        <div>
          <h3 className="font-medium text-muted-foreground">סינונים פעילים</h3>
          <dl className="mt-1 divide-y divide-border [overflow-wrap:anywhere]">
            {filters.map(([name, value]) => (
              <div key={name} className="flex justify-between gap-3 py-2">
                <dt className="text-muted-foreground">{/^[a-z]/i.test(name) ? (name === "search" || name === "q" ? "חיפוש" : "סינון") : name}</dt>
                <dd className="text-end"><bdi>{compactHebrewDates(/^\d{4}-\d{2}-\d{2}$/.test(value) ? hebrewDate(value) : value)}</bdi></dd>
              </div>
            ))}
          </dl>
        </div>
      ) : null}
      {selected.length ? (
        <div>
          <h3 className="font-medium text-muted-foreground">רשומות שנבחרו ({selected.length})</h3>
          <ul className="mt-2 space-y-1">
            {selected.slice(0, 8).map((record) => <li key={record.type + record.id} className="truncate" title={record.label}>{record.label}</li>)}
          </ul>
        </div>
      ) : null}
      {answerPath}
      <div className="space-y-2 border-t pt-4">
        {exportAction ? (
          <button type="button" onClick={() => handleChip(exportAction)} disabled={state.busy}
            className={cn("flex min-h-9 w-full items-center gap-2 rounded-lg border bg-card px-3 py-2 text-start font-medium hover:border-primary/40 disabled:opacity-50", tokens.focusRing)}>
            <FileDown aria-hidden className="h-4 w-4 shrink-0 text-primary" />{exportAction.label}
          </button>
        ) : null}
        <button type="button" onClick={() => setExpanded(false)} className={cn("flex w-full items-center gap-2 rounded-lg py-2 text-muted-foreground hover:text-primary", tokens.focusRing)}>
          <Minimize2 aria-hidden className="h-4 w-4" />חזרה למסך עם השיחה
        </button>
      </div>
    </aside>
  ) : null;

  const readingOnPhone = variant === "sheet" && state.tab === "chat" && state.conversation.messages.length > 0;
  const showPath = readingOnPhone && historySteps.length > 1;
  const panel = (
    <section
      ref={panelRef}
      tabIndex={-1}
      role="dialog"
      aria-modal={variant === "sheet" || focused ? true : undefined}
      aria-label="שאלו את הנתונים"
      dir="rtl"
      data-assistant-panel={variant}
      data-working={state.busy}
      data-reading={state.tab === "chat" && state.conversation.messages.length > 0}
      data-expanded={focused}
      data-has-path={showPath}
      onPointerDown={event => {
        if (pathOpen && !(event.target as Element).closest(".index-path,.show-path")) setPathOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          if (pathOpen) {
            setPathOpen(false);
            pathButton.current?.focus();
          } else if (focused) setExpanded(false);
          else handleClose();
        }
      }}
      className={cn(
        "flex flex-col bg-card text-foreground outline-none",
        focused ? "fixed inset-0 z-[60] h-dvh" : variant === "docked"
          ? "sticky top-0 h-dvh shrink-0 border-s animate-in fade-in-0 slide-in-from-left-6 duration-200 ease-out motion-reduce:animate-none"
          : "fixed inset-x-0 bottom-0 z-[60] h-dvh animate-in slide-in-from-bottom duration-300 ease-out motion-reduce:animate-none",
      )}
      style={variant === "docked" && !focused ? { width: dock.width } : undefined}
    >
      {focused ? null : variant === "docked" ? (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="שינוי רוחב"
          onPointerDown={onResizeStart}
          onPointerMove={onResizeMove}
          onPointerUp={onResizeEnd}
          onPointerCancel={onResizeEnd}
          className="absolute inset-y-0 -right-1 z-10 w-2 cursor-col-resize transition-colors duration-150 hover:bg-primary/20"
        />
      ) : null}
      <header className={cn("shrink-0 border-b px-4 py-2 lg:py-3", focused && "flex items-center gap-6 px-6")}>
        <div className="flex min-w-0 flex-1 items-center gap-1">
          <span aria-hidden className="sheet-mark"><AssistantSignal /></span>
          <div className="min-w-0 flex-1">
            <h2 className="text-[17px] font-semibold">{readingOnPhone ? (
              <button className="flex w-full items-center gap-1 text-start" type="button" aria-expanded={tabsOpen}
                onClick={() => { setPathOpen(false); setTabsOpen(open => !open); }} aria-label="שאלו · שיחה, היסטוריה, שמורים וזיכרון">
                שאלו <ChevronDown aria-hidden className={cn("transition-transform motion-reduce:transition-none", tabsOpen && "rotate-180")} />
              </button>
            ) : "שאלו"}</h2>
            {/* Up to two lines, so the range the answer used ("… · 1.1–10.12.2026") is never cut off. */}
            <p className="line-clamp-2 text-[13px] leading-4 text-muted-foreground" title={headerContext}><HeaderScope text={compactHebrewDates(headerContext)} /></p>
          </div>
          {showPath && previousStep ? (
            <button type="button" className="previous-result" aria-label={`חזרה לתשובה הקודמת · ${previousStep.title}`}
              onClick={() => visitAnswer(previousStep.index)}>
              <ArrowRight aria-hidden size={16} />חזרה
            </button>
          ) : null}
          {showPath ? (
            <button type="button" className="show-path" ref={pathButton}
              aria-expanded={pathOpen} aria-label={`תשובות בשיחה · ${historySteps.length} תשובות`}
              onClick={() => { setTabsOpen(false); setPathOpen(open => !open); }}>
              תשובות
              <span><bdi dir="ltr">{stepIndex + 1}/{historySteps.length}</bdi>
                <ChevronDown size={14} aria-hidden />
              </span>
            </button>
          ) : null}
          <button type="button" hidden={showPath && !tabsOpen} onClick={() => { reportChat.clear(); dock.newChat(); }} disabled={state.busy || (!reportChat.panel && !state.conversation.messages.length)} aria-label="שיחה חדשה" title="שיחה חדשה" className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-sunken hover:text-foreground disabled:opacity-40", tokens.focusRing)}>
            <Plus className="h-4 w-4" aria-hidden />
          </button>
          {variant === "docked" ? (
            <button type="button" onClick={() => setExpanded((open) => !open)} aria-label={focused ? "מזעור השיחה" : "הרחבת השיחה"} title={focused ? "מזעור השיחה (Esc)" : "הרחבת השיחה"} className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-sunken hover:text-foreground", tokens.focusRing)}>
              {focused ? <Minimize2 className="h-4 w-4" aria-hidden /> : <Maximize2 className="h-4 w-4" aria-hidden />}
            </button>
          ) : null}
          <button type="button" onClick={handleClose} aria-label="סגירה" title="סגירה (Esc)" className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-sunken hover:text-foreground", tokens.focusRing)}>
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>
        <div role="tablist" aria-label="שאלו" className={cn(readingOnPhone && !tabsOpen ? "hidden" : "grid", "grid-cols-4 gap-1 rounded-xl bg-sunken p-1", focused ? "order-first w-96" : "mt-2 lg:mt-3")}>
          {TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={state.tab === tab.id}
              onClick={() => { setTabsOpen(false); if (tab.id !== "chat") setReview(false); dock.setTab(tab.id); }}
              className={cn("relative h-9 rounded-lg text-[14px] transition-colors duration-150", state.tab === tab.id ? "bg-card font-semibold text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground", tokens.focusRing)}
            >
              <tab.icon size={16} aria-hidden />{tab.label}
            </button>
          ))}
        </div>
        {showPath && pathOpen ? answerPath : null}
      </header>
      <div className="flex min-h-0 flex-1">
        {contextPane}
        <div className="sheet-main flex min-w-0 flex-1 flex-col">
          {reportChat.panel ?? (state.tab === "chat" ? (
            <>
              <AssistantThread
                turns={state.conversation.messages}
                busy={state.busy}
                startedAt={state.startedAt}
                stages={state.stages}
                error={state.error ? failureCopy(state.error.code) : null}
                errorTone={state.error?.code === "CHAT_CANCELLED" ? "stopped" : "error"}
                onRetry={state.error?.input.prompt ? dock.retry : undefined}
                onAsk={(input) => dock.ask(input)}
                onStop={dock.stop}
                empty={review && dashboardTopic ? (
                  <AssistantReview stage={liveFilters["שלב ייצור"]} topic={dashboardTopic} counts={liveContext.counts ?? {}} onAdd={text => composer.current?.append(text)} />
                ) : empty}
                pending={live}
                className="px-4 py-3 lg:px-5 lg:py-5"
              />
              <AssistantComposer onReviewChange={setReview} ref={composer} busy={state.busy} startedAt={state.startedAt} onSend={handleSend} onStop={dock.stop} large={variant === "sheet"} />
            </>
          ) : (
            <div className="min-h-0 flex-1 overflow-y-auto">
              {state.tab === "history" ? <AssistantHistory onOpen={dock.openConversation} screen={dock.title} /> : null}
              {state.tab === "saved" ? <AssistantSaved onRun={(input) => dock.ask(input)} /> : null}
              {state.tab === "memory" ? <AssistantMemory onNavigate={variant === "sheet" || focused ? dock.close : undefined} /> : null}
            </div>
          ))}
        </div>
      </div>
    </section>
  );

  if (variant === "docked") return panel;
  return createPortal(
    <>
      <div aria-hidden onClick={handleClose} className="fixed inset-0 z-[59] bg-foreground/30 animate-in fade-in-0 duration-200 motion-reduce:animate-none" />
      {panel}
    </>,
    document.body,
  );
}
