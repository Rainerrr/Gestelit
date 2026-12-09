"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  MessageSquare,
  Send,
  UserRound,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { useAdminGuard } from "@/hooks/useAdminGuard";
import {
  createWorkerChatThreadApi,
  fetchWorkerChatMessagesApi,
  fetchWorkerChatThreadsApi,
  markWorkerChatThreadReadApi,
  sendWorkerChatMessageApi,
  fetchAdminChatMessagesApi,
  fetchAdminChatThreadsApi,
  markAdminChatThreadReadApi,
  sendAdminChatMessageApi,
  updateAdminChatThreadApi,
  createAdminChatThreadApi,
} from "@/lib/api/chat";
import { fetchActiveSessionsAdminApi } from "@/lib/api/admin-management";
import { cn } from "@/lib/utils";
import { ScopeSwitch } from "@/components/kit/page/scope-switch";
import { EmptyLine, InlineError, RefreshingHint, SkeletonRows } from "@/components/kit/data/states";
import type { ChatMessage, ChatThread } from "@/lib/data/chat";
import type { ActiveSession } from "@/lib/data/admin-dashboard";

const QUICK_REPLIES = ["קיבלתי", "צריך עזרה", "בוצע", "אפשר להתקשר"];

const readableChatError = (error: unknown) => {
  const message = error instanceof Error ? error.message : "";
  if (message === "CHAT_SCHEMA_MISSING") {
    return "מודול ההודעות עדיין לא הותקן בבסיס הנתונים. יש להריץ את מיגרציית chat_threads/chat_messages לפני שימוש.";
  }
  return "לא ניתן לטעון הודעות כרגע. נסו שוב.";
};

const formatTime = (value: string | null | undefined) => {
  if (!value) return "";
  try {
    return new Intl.DateTimeFormat("he-IL", {
      hour: "2-digit",
      minute: "2-digit",
      day: "2-digit",
      month: "2-digit",
    }).format(new Date(value));
  } catch {
    return "";
  }
};

const threadTitle = (thread: ChatThread) => {
  const snapshot = thread.context_snapshot ?? {};
  return (
    thread.subject ||
    snapshot.jobNumber ||
    snapshot.jobItemName ||
    snapshot.stationName ||
    "שיחה תפעולית"
  );
};

const threadSubtitle = (thread: ChatThread) => {
  const snapshot = thread.context_snapshot ?? {};
  return [snapshot.workerName, snapshot.stationName, snapshot.jobItemName]
    .filter(Boolean)
    .join(" · ");
};

function ChatEmptyState({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <div className="flex min-h-[280px] flex-col items-center justify-center rounded-xl border border-dashed border-border bg-muted/20 p-8 text-center">
      <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
        <MessageSquare className="h-6 w-6" />
      </div>
      <h3 className="text-base font-semibold text-foreground">{title}</h3>
      <p className="mt-2 max-w-sm text-sm leading-6 text-muted-foreground">
        {description}
      </p>
    </div>
  );
}

function ChatErrorState({
  onRetry,
  message = "לא ניתן לטעון הודעות כרגע. נסו שוב.",
}: {
  onRetry: () => void;
  message?: string;
}) {
  return (
    <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive">
      <div className="flex items-center gap-2 font-semibold">
        <AlertTriangle className="h-4 w-4" />
        <span>{message}</span>
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={onRetry}
        className="mt-3 border-destructive/30"
      >
        נסה שוב
      </Button>
    </div>
  );
}

function ConversationList({
  threads,
  selectedId,
  onSelect,
  isLoading,
  variant = "admin",
}: {
  threads: ChatThread[];
  selectedId: string | null;
  onSelect: (thread: ChatThread) => void;
  isLoading: boolean;
  variant?: "admin" | "worker";
}) {
  if (isLoading) {
    return (
      <div className="space-y-2">
        {Array.from({ length: 5 }).map((_, index) => (
          <div
            key={index}
            className="h-20 animate-pulse rounded-xl border border-border bg-muted/30"
          />
        ))}
      </div>
    );
  }

  if (threads.length === 0) {
    return (
      <ChatEmptyState
        title={variant === "worker" ? "אין הודעות כרגע" : "אין שיחות פתוחות"}
        description={
          variant === "worker"
            ? "כשתתקבל הודעה מהמנהל היא תופיע כאן. אפשר גם לפתוח שיחה חדשה מהכפתור למטה."
            : "הודעות מעובדים ומשיחות פעילות יופיעו כאן בזמן אמת."
        }
      />
    );
  }

  return (
    <div className="space-y-2">
      {threads.map((thread) => {
        const active = selectedId === thread.id;
        return (
          <button
            key={thread.id}
            type="button"
            onClick={() => onSelect(thread)}
            className={cn(
              "w-full rounded-xl border p-3 text-right transition",
              active
                ? "border-primary/40 bg-primary/10"
                : "border-border bg-card hover:border-primary/30 hover:bg-muted/30",
            )}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="truncate text-sm font-semibold text-foreground">
                    {threadTitle(thread)}
                  </span>
                  {thread.priority === "urgent" ? (
                    <Badge className="border-amber-500/30 bg-amber-500/10 text-amber-600">
                      דחוף
                    </Badge>
                  ) : null}
                  {thread.unread_count > 0 ? (
                    <Badge className="bg-primary text-primary-foreground">
                      {thread.unread_count}
                    </Badge>
                  ) : null}
                </div>
                <p className="mt-1 truncate text-xs text-muted-foreground">
                  {threadSubtitle(thread) || "שיחת מערכת"}
                </p>
                <p className="mt-2 line-clamp-1 text-sm text-muted-foreground">
                  {thread.last_message_preview || "אין הודעות עדיין"}
                </p>
              </div>
              <time className="shrink-0 font-mono text-[11px] text-muted-foreground">
                {formatTime(thread.last_message_at ?? thread.created_at)}
              </time>
            </div>
          </button>
        );
      })}
    </div>
  );
}

function MessageThread({
  thread,
  messages,
  isLoading,
  mode,
}: {
  thread: ChatThread | null;
  messages: ChatMessage[];
  isLoading: boolean;
  mode: "admin" | "worker";
}) {
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length, thread?.id]);

  if (!thread) {
    return (
      <ChatEmptyState
        title="אין שיחה נבחרת"
        description="בחר שיחה מהרשימה כדי לראות הודעות ולהגיב."
      />
    );
  }

  if (isLoading) {
    return (
      <div className="space-y-3 p-4">
        {Array.from({ length: 5 }).map((_, index) => (
          <div
            key={index}
            className={cn(
              "h-14 animate-pulse rounded-2xl bg-muted/40",
              index % 2 === 0 ? "mr-auto w-3/5" : "ml-auto w-2/3",
            )}
          />
        ))}
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-[360px] flex-col overflow-hidden rounded-xl border border-border bg-background">
      <div className="border-b border-border bg-card/80 px-4 py-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-foreground">
              {threadTitle(thread)}
            </h3>
            <p className="mt-1 text-xs text-muted-foreground">
              {threadSubtitle(thread)}
            </p>
          </div>
          {thread.priority === "urgent" ? (
            <Badge className="border-amber-500/30 bg-amber-500/10 text-amber-600">
              דחוף
            </Badge>
          ) : null}
        </div>
      </div>
      <div className="flex-1 space-y-3 overflow-y-auto p-4">
        {messages.length === 0 ? (
          <p className="py-12 text-center text-sm text-muted-foreground">
            אין הודעות בשיחה הזו עדיין.
          </p>
        ) : (
          messages.map((message) => {
            const own =
              mode === "admin"
                ? message.sender_type === "admin"
                : message.sender_type === "worker";
            return (
              <div
                key={message.id}
                className={cn("flex", own ? "justify-start" : "justify-end")}
              >
                <div
                  className={cn(
                    "max-w-[82%] rounded-2xl px-4 py-3 shadow-sm",
                    own
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted text-foreground",
                  )}
                >
                  <div className="mb-1 flex items-center gap-2 text-[11px] opacity-80">
                    <UserRound className="h-3 w-3" />
                    <span>{message.sender_label}</span>
                    <time className="font-mono">{formatTime(message.created_at)}</time>
                  </div>
                  <p className="whitespace-pre-wrap text-sm leading-6">{message.body}</p>
                </div>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>
    </div>
  );
}

function MessageComposer({
  disabled,
  placeholder,
  onSend,
  quickReplies,
}: {
  disabled?: boolean;
  placeholder: string;
  onSend: (body: string) => Promise<void>;
  quickReplies?: string[];
}) {
  const [body, setBody] = useState("");
  const [isSending, setIsSending] = useState(false);
  const canSend = body.trim().length > 0 && !disabled && !isSending;

  const send = async (nextBody = body) => {
    const value = nextBody.trim();
    if (!value || disabled || isSending) return;
    setIsSending(true);
    try {
      await onSend(value);
      setBody("");
    } finally {
      setIsSending(false);
    }
  };

  return (
    <div className="space-y-3 border-t border-border bg-card/80 p-3">
      {quickReplies?.length ? (
        <div className="flex flex-wrap gap-2">
          {quickReplies.map((reply) => (
            <Button
              key={reply}
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled || isSending}
              onClick={() => void send(reply)}
              className="min-h-10 rounded-full"
            >
              {reply}
            </Button>
          ))}
        </div>
      ) : null}
      <div className="flex items-end gap-2">
        <Textarea
          value={body}
          onChange={(event) => setBody(event.target.value)}
          placeholder={placeholder}
          maxLength={1000}
          rows={2}
          className="min-h-[52px] resize-none text-right"
          disabled={disabled || isSending}
        />
        <Button
          type="button"
          size="icon"
          className="h-12 w-12 shrink-0 rounded-xl"
          disabled={!canSend}
          onClick={() => void send()}
          aria-label="שלח הודעה"
        >
          <Send className="h-5 w-5" />
        </Button>
      </div>
    </div>
  );
}

/* ==========================================================================================================
 * Admin side (admin spec §5.11): הודעות לרצפה. One list + one thread (no three empty panes), the new-message
 * sheet ("במשמרת עכשיו: n עובדים", only connected workers), and nothing marked read unless a thread is opened.
 * URL state on /admin/messages: ?status=open|all|closed · ?thread=<id> · ?message=1 (&station=<id>) opens the sheet.
 * ======================================================================================================== */

const STATUS_OPTIONS: { value: "open" | "all" | "closed"; label: string }[] = [
  { value: "open", label: "פתוחות" },
  { value: "all", label: "הכל" },
  { value: "closed", label: "סגורות" },
];

const isConsoleStatus = (value: string | null): value is "open" | "all" | "closed" => value === "open" || value === "all" || value === "closed";

function useConsoleUrl() {
  const router = useRouter();
  const pathname = usePathname() || "/admin/messages";
  const searchParams = useSearchParams();
  const setParams = useCallback(
    (changes: Record<string, string | null>) => {
      const next = new URLSearchParams(searchParams?.toString() ?? "");
      for (const [key, value] of Object.entries(changes)) {
        if (value === null || value === "") next.delete(key);
        else next.set(key, value);
      }
      const query = next.toString();
      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
    },
    [pathname, router, searchParams],
  );
  return { searchParams, setParams };
}

function AdminThreadRow({ thread, active, onOpen }: { thread: ChatThread; active: boolean; onOpen: () => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        aria-current={active ? "true" : undefined}
        className={cn(
          "block w-full px-3 py-2.5 text-start hover:bg-sunken focus-visible:bg-sunken focus-visible:outline-none",
          active && "bg-primary-tint shadow-[inset_-2px_0_0_hsl(var(--primary))]",
        )}
      >
        <span className="flex items-baseline justify-between gap-3">
          <span className={cn("min-w-0 truncate text-[14px]", thread.unread_count > 0 && "font-semibold")}>{threadTitle(thread)}</span>
          <time className="num shrink-0 text-[12px] text-ink-3">{formatTime(thread.last_message_at ?? thread.created_at)}</time>
        </span>
        <span className="mt-0.5 flex items-center gap-2 text-[13px] text-muted-foreground">
          <span className="min-w-0 flex-1 truncate">{thread.last_message_preview || threadSubtitle(thread) || "אין הודעות עדיין"}</span>
          {thread.priority === "urgent" ? <span className="shrink-0 text-[12px] font-medium text-due">דחוף</span> : null}
          {thread.unread_count > 0 ? (
            <span className="num inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-sunken px-1.5 text-[11px] font-semibold text-foreground">
              <bdi>{thread.unread_count > 9 ? "9+" : thread.unread_count}</bdi>
            </span>
          ) : null}
        </span>
      </button>
    </li>
  );
}

function AdminThreadView({ thread, messages, loading, error, onRetry, onSend, onToggleClosed, onBack }: {
  thread: ChatThread;
  messages: ChatMessage[];
  loading: boolean;
  error: boolean;
  onRetry: () => void;
  onSend: (body: string) => Promise<void>;
  onToggleClosed: () => Promise<void>;
  onBack: () => void;
}) {
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState(false);
  const closed = thread.status === "closed";
  const snapshot = thread.context_snapshot ?? {};
  const facts = [snapshot.workerName, snapshot.stationName, snapshot.jobNumber ? `עבודה ${snapshot.jobNumber}` : null, snapshot.currentStatusLabel].filter(Boolean);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [messages.length, thread.id]);

  const send = async (value = body) => {
    const text = value.trim();
    if (!text || sending || closed) return;
    setSending(true);
    setSendError(false);
    try {
      await onSend(text);
      setBody("");
    } catch {
      setSendError(true);
    } finally {
      setSending(false);
    }
  };

  return (
    <section aria-label={threadTitle(thread)} className="flex min-h-[420px] min-w-0 flex-col rounded-lg border bg-card lg:h-[calc(100dvh-13rem)]">
      <header className="flex items-start justify-between gap-3 border-b px-4 py-3">
        <div className="min-w-0">
          <button type="button" onClick={onBack} className="mb-1 text-[13px] text-muted-foreground hover:text-foreground lg:hidden">→ כל השיחות</button>
          <h2 className="truncate text-[15px] font-semibold">{threadTitle(thread)}</h2>
          {facts.length ? <p className="truncate text-[13px] text-muted-foreground">{facts.join(" · ")}</p> : null}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {closed ? <span className="text-[12px] text-ink-3">סגורה</span> : null}
          {thread.priority === "urgent" ? <span className="text-[12px] font-medium text-due">דחוף</span> : null}
          <Button type="button" variant="ghost" size="sm" onClick={() => void onToggleClosed()}>{closed ? "פתיחה מחדש" : "סגירת השיחה"}</Button>
        </div>
      </header>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-4 py-3">
        {loading && !messages.length ? (
          <div className="space-y-2" aria-hidden>
            {[0, 1, 2].map((index) => <div key={index} className={cn("h-12 animate-pulse rounded-lg bg-muted", index % 2 ? "ms-auto w-1/2" : "w-3/5")} />)}
          </div>
        ) : error ? (
          <InlineError onRetry={onRetry} />
        ) : !messages.length ? (
          <EmptyLine text="אין הודעות בשיחה הזו עדיין." />
        ) : (
          messages.map((message) => {
            const own = message.sender_type === "admin";
            return (
              <div key={message.id} className={cn("flex", own ? "justify-start" : "justify-end")}>
                <div className={cn("max-w-[82%] rounded-lg px-3 py-2", own ? "bg-primary-tint" : "bg-sunken")}>
                  <p className="mb-0.5 text-[12px] text-muted-foreground">
                    {message.sender_label} · <time className="num">{formatTime(message.created_at)}</time>
                  </p>
                  <p className="whitespace-pre-wrap text-[14px] leading-6">{message.body}</p>
                </div>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>
      <form
        className="space-y-2 border-t px-3 py-3"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        {!closed ? (
          <div className="flex flex-wrap gap-1.5">
            {QUICK_REPLIES.map((reply) => (
              <Button key={reply} type="button" variant="outline" size="sm" className="h-8" disabled={sending} onClick={() => void send(reply)}>{reply}</Button>
            ))}
          </div>
        ) : null}
        <div className="flex items-end gap-2">
          <Textarea
            aria-label="הודעה לעובד"
            value={body}
            onChange={(event) => setBody(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void send();
              }
            }}
            placeholder={closed ? "השיחה סגורה. פתחו אותה כדי לשלוח הודעה." : "הודעה לעובד…"}
            maxLength={1000}
            rows={2}
            disabled={closed || sending}
            className="min-h-[44px] resize-none text-[16px] lg:text-sm"
          />
          <Button type="submit" disabled={closed || sending || !body.trim()}>שליחה</Button>
        </div>
        {sendError ? <p role="alert" className="text-[12px] text-late">ההודעה לא נשלחה. נסו שוב.</p> : null}
      </form>
    </section>
  );
}

export function AdminChatConsole() {
  const { hasAccess } = useAdminGuard();
  const { searchParams, setParams } = useConsoleUrl();
  const statusParam = searchParams?.get("status") ?? null;
  const status = isConsoleStatus(statusParam) ? statusParam : "open";
  const threadId = searchParams?.get("thread") ?? null;
  const [query, setQuery] = useState(searchParams?.get("q") ?? "");
  const [threads, setThreads] = useState<ChatThread[]>([]);
  const [selected, setSelected] = useState<ChatThread | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingThreads, setLoadingThreads] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [threadsError, setThreadsError] = useState<string | null>(null);
  const [messagesError, setMessagesError] = useState(false);
  const loadedOnce = useRef(false);
  const readRef = useRef<string | null>(null);

  const loadThreads = useCallback(async () => {
    if (loadedOnce.current) setRefreshing(true);
    setThreadsError(null);
    try {
      const { threads: data } = await fetchAdminChatThreadsApi({ q: query.trim() || undefined, status });
      setThreads(data);
      loadedOnce.current = true;
    } catch (error) {
      setThreadsError(readableChatError(error));
    } finally {
      setLoadingThreads(false);
      setRefreshing(false);
    }
  }, [query, status]);

  const loadMessages = useCallback(async (id: string) => {
    setMessagesError(false);
    try {
      const { messages: data } = await fetchAdminChatMessagesApi(id);
      setMessages(data);
    } catch {
      setMessagesError(true);
    } finally {
      setLoadingMessages(false);
    }
  }, []);

  useEffect(() => {
    if (hasAccess !== true) return;
    const timer = setTimeout(() => void loadThreads(), query ? 250 : 0);
    const interval = setInterval(() => void loadThreads(), 15_000);
    return () => {
      clearTimeout(timer);
      clearInterval(interval);
    };
  }, [hasAccess, loadThreads, query]);

  // The open thread follows ?thread=. Opening it (a click or a link) is the only thing that marks it read (R14).
  useEffect(() => {
    if (hasAccess !== true || !threadId) {
      setSelected(null);
      setMessages([]);
      return;
    }
    const fromList = threads.find((thread) => thread.id === threadId);
    if (fromList) setSelected(fromList);
    if (readRef.current === threadId) return;
    readRef.current = threadId;
    setMessages([]);
    setLoadingMessages(true);
    void loadMessages(threadId);
    void markAdminChatThreadReadApi(threadId).catch(() => undefined);
  }, [hasAccess, threadId, threads, loadMessages]);

  useEffect(() => {
    if (!threadId) return;
    const interval = setInterval(() => void loadMessages(threadId), 5_000);
    return () => clearInterval(interval);
  }, [threadId, loadMessages]);

  const openThread = (thread: ChatThread) => {
    readRef.current = null;
    setSelected(thread);
    setParams({ thread: thread.id });
  };

  const send = async (body: string) => {
    if (!selected) return;
    const { message } = await sendAdminChatMessageApi(selected.id, body);
    setMessages((current) => [...current, message]);
    void loadThreads();
  };

  const toggleClosed = async () => {
    if (!selected) return;
    const { thread } = await updateAdminChatThreadApi(selected.id, { status: selected.status === "open" ? "closed" : "open" });
    setSelected(thread);
    await loadThreads();
  };

  if (hasAccess !== true) return null;

  const emptyList = status === "all"
    ? { text: "עדיין לא נשלחו הודעות. הודעה חדשה נשלחת לעובד שנמצא במשמרת.", action: <button type="button" className="text-primary hover:underline" onClick={() => setParams({ message: "1" })}>הודעה חדשה</button> }
    : status === "open"
      ? { text: query ? "אין שיחות פתוחות שמתאימות לחיפוש." : "אין שיחות פתוחות.", action: <button type="button" className="text-primary hover:underline" onClick={() => setParams({ status: "all" })}>כל השיחות</button> }
      : { text: "אין שיחות סגורות.", action: null };

  return (
    <div className="grid min-w-0 gap-4 lg:grid-cols-[340px_minmax(0,1fr)]">
      <div className={cn("min-w-0 space-y-3", threadId && "max-lg:hidden")}>
        <div className="flex flex-wrap items-center gap-2">
          <ScopeSwitch size="sm" ariaLabel="מצב השיחה" options={STATUS_OPTIONS} value={status} onChange={(value) => setParams({ status: value === "open" ? null : value })} />
          <Input
            type="search"
            aria-label="חיפוש שיחה"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setParams({ q: event.target.value.trim() || null });
            }}
            placeholder="עובד, תחנה או עבודה"
            className="h-10 min-w-0 flex-1 lg:h-8"
          />
          {refreshing ? <RefreshingHint /> : null}
        </div>
        <div className="rounded-lg border bg-card">
          {loadingThreads && !threads.length ? (
            <SkeletonRows count={6} variant="item" />
          ) : threadsError ? (
            <InlineError text={threadsError} onRetry={() => void loadThreads()} className="px-3" />
          ) : !threads.length ? (
            <EmptyLine text={emptyList.text} action={emptyList.action} />
          ) : (
            <ul className="divide-y">
              {threads.map((thread) => <AdminThreadRow key={thread.id} thread={thread} active={thread.id === threadId} onOpen={() => openThread(thread)} />)}
            </ul>
          )}
        </div>
      </div>
      <div className={cn("min-w-0", !threadId && "max-lg:hidden")}>
        {selected ? (
          <AdminThreadView
            thread={selected}
            messages={messages}
            loading={loadingMessages}
            error={messagesError}
            onRetry={() => void loadMessages(selected.id)}
            onSend={send}
            onToggleClosed={toggleClosed}
            onBack={() => setParams({ thread: null })}
          />
        ) : threadId && loadingThreads ? (
          <div className="rounded-lg border bg-card"><SkeletonRows count={4} variant="item" /></div>
        ) : (
          <div className="rounded-lg border bg-card">
            <EmptyLine text={threads.length ? "בחרו שיחה מהרשימה כדי לקרוא ולהשיב." : "כשעובד ישלח הודעה או שתשלחו הודעה חדשה, השיחה תופיע כאן."} />
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * "הודעה לרצפה" sheet (admin spec §5.11). Header "במשמרת עכשיו: {n} עובדים"; the recipient list holds only the
 * workers connected right now (open sessions), optionally starting with one station's workers. Sends one message
 * as a new thread. Used by /admin/messages and, through FloorMessageSheetFromUrl, by עבודות and משמרת.
 */
export function FloorMessageSheet({ open, onOpenChange, stationId, onSent }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Start with this station's workers (?station=). */
  stationId?: string | null;
  onSent?: (thread: ChatThread) => void;
}) {
  const [sessions, setSessions] = useState<ActiveSession[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [sessionId, setSessionId] = useState("");
  const [body, setBody] = useState("");
  const [urgent, setUrgent] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(false);
    try {
      const { sessions: data } = await fetchActiveSessionsAdminApi();
      const sorted = [...data].sort((a, b) => a.workerName.localeCompare(b.workerName, "he"));
      setSessions(sorted);
      const atStation = stationId ? sorted.filter((session) => session.stationId === stationId) : [];
      setSessionId(atStation.length === 1 ? atStation[0].id : sorted.length === 1 ? sorted[0].id : "");
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [stationId]);

  useEffect(() => {
    if (!open) return;
    setBody("");
    setUrgent(false);
    setSendError(false);
    void load();
  }, [open, load]);

  const ordered = stationId
    ? [...sessions.filter((s) => s.stationId === stationId), ...sessions.filter((s) => s.stationId !== stationId)]
    : sessions;

  const handleSend = async () => {
    if (!sessionId || !body.trim()) return;
    setSending(true);
    setSendError(false);
    try {
      const { thread } = await createAdminChatThreadApi({ sessionId, body: body.trim(), priority: urgent ? "urgent" : "normal", subject: "הודעה מהמנהל" });
      onOpenChange(false);
      onSent?.(thread);
    } catch {
      setSendError(true);
    } finally {
      setSending(false);
    }
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="left" dir="rtl" className="flex w-full flex-col gap-4 overflow-y-auto sm:max-w-[440px]">
        <SheetHeader className="text-start">
          <SheetTitle>הודעה לרצפה</SheetTitle>
          <SheetDescription>
            {loading ? "בודק מי במשמרת…" : error ? "לא הצלחנו לבדוק מי במשמרת." : <>במשמרת עכשיו: <span className="num">{sessions.length}</span> עובדים</>}
          </SheetDescription>
        </SheetHeader>
        {error ? (
          <InlineError onRetry={() => void load()} />
        ) : loading ? (
          <SkeletonRows count={3} variant="line" />
        ) : !sessions.length ? (
          <EmptyLine
            className="px-0"
            text="אין עובדים במשמרת כרגע, ולכן אין למי לשלוח הודעה."
            action={<Link href="/admin/messages?status=all" className="text-primary hover:underline" onClick={() => onOpenChange(false)}>שיחות קודמות</Link>}
          />
        ) : (
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              void handleSend();
            }}
          >
            <label className="block space-y-1 text-[12px] text-muted-foreground">
              <span>למי</span>
              <select
                value={sessionId}
                onChange={(event) => setSessionId(event.target.value)}
                className="h-10 w-full rounded-md border border-input bg-card px-2.5 text-[16px] text-foreground lg:h-9 lg:text-sm"
              >
                <option value="">בחירת עובד במשמרת</option>
                {ordered.map((session) => (
                  <option key={session.id} value={session.id}>
                    {session.workerName} · {session.stationName}{session.jobNumber ? ` · ${session.jobNumber}` : ""}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1 text-[12px] text-muted-foreground">
              <span>הודעה</span>
              <Textarea value={body} onChange={(event) => setBody(event.target.value)} maxLength={1000} rows={4} className="text-[16px] lg:text-sm" placeholder="הודעה קצרה לעובד…" />
            </label>
            <label className="flex items-center gap-2 text-[13px]">
              <input type="checkbox" checked={urgent} onChange={(event) => setUrgent(event.target.checked)} className="h-4 w-4 accent-[hsl(var(--primary))]" />
              דחוף
            </label>
            {sendError ? <p role="alert" className="text-[12px] text-late">ההודעה לא נשלחה. נסו שוב.</p> : null}
            <div className="flex items-center gap-2">
              <Button type="submit" disabled={sending || !sessionId || !body.trim()}>שליחה</Button>
              <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>ביטול</Button>
            </div>
          </form>
        )}
      </SheetContent>
    </Sheet>
  );
}

/**
 * The sheet driven by the URL (`?message=1&station=<id>`), for the pages that open it: עבודות and משמרת (P2a) mount
 * <FloorMessageSheetFromUrl /> once and link to "?message=1&station=…". After sending it opens the thread.
 */
export function FloorMessageSheetFromUrl() {
  const router = useRouter();
  const { searchParams, setParams } = useConsoleUrl();
  const open = searchParams?.get("message") === "1";
  return (
    <FloorMessageSheet
      open={open}
      stationId={searchParams?.get("station") ?? null}
      onOpenChange={(next) => {
        if (!next) setParams({ message: null, station: null });
      }}
      onSent={(thread) => router.push(`/admin/messages?thread=${thread.id}`)}
    />
  );
}

export function WorkerChatSheet({ sessionId }: { sessionId?: string | null }) {
  const [open, setOpen] = useState(false);
  const [threads, setThreads] = useState<ChatThread[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [selectedThread, setSelectedThread] = useState<ChatThread | null>(null);
  const [newMessage, setNewMessage] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const unreadCount = useMemo(
    () => threads.reduce((sum, thread) => sum + thread.unread_count, 0),
    [threads],
  );

  const loadThreads = useCallback(async () => {
    if (!sessionId) return;
    setError(null);
    setIsLoading(true);
    try {
      const { threads: data } = await fetchWorkerChatThreadsApi({ sessionId });
      setThreads(data);
      setSelectedThread((current) => {
        if (!current) return data[0] ?? null;
        return data.find((thread) => thread.id === current.id) ?? data[0] ?? null;
      });
    } catch (loadError) {
      setError(readableChatError(loadError));
    } finally {
      setIsLoading(false);
    }
  }, [sessionId]);

  const loadMessages = useCallback(async (thread: ChatThread | null) => {
    if (!thread) {
      setMessages([]);
      return;
    }
    const { messages: data } = await fetchWorkerChatMessagesApi(thread.id);
    setMessages(data);
    await markWorkerChatThreadReadApi(thread.id);
  }, []);

  useEffect(() => {
    if (open) void loadThreads();
  }, [open, loadThreads]);

  useEffect(() => {
    if (open) void loadMessages(selectedThread);
  }, [open, selectedThread, loadMessages]);

  useEffect(() => {
    if (!sessionId) return;
    const interval = setInterval(() => {
      void loadThreads();
      if (open) void loadMessages(selectedThread);
    }, 5000);
    return () => clearInterval(interval);
  }, [sessionId, open, loadThreads, loadMessages, selectedThread]);

  const startThread = async () => {
    if (!sessionId || !newMessage.trim()) return;
    const { thread, message } = await createWorkerChatThreadApi({
      sessionId,
      body: newMessage.trim(),
      subject: "פנייה מהמפעיל",
    });
    setThreads((current) => [thread, ...current]);
    setSelectedThread(thread);
    setMessages(message ? [message] : []);
    setNewMessage("");
  };

  const send = async (body: string) => {
    if (!selectedThread) return;
    const { message } = await sendWorkerChatMessageApi(selectedThread.id, body);
    setMessages((current) => [...current, message]);
    await loadThreads();
  };

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button
          type="button"
          variant="outline"
          className="relative min-h-11 rounded-xl"
          disabled={!sessionId}
        >
          <MessageSquare className="h-4 w-4" />
          הודעות
          {unreadCount > 0 ? (
            <span className="absolute -left-2 -top-2 flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 text-[11px] font-bold text-primary-foreground">
              {unreadCount > 9 ? "9+" : unreadCount}
            </span>
          ) : null}
        </Button>
      </SheetTrigger>
      <SheetContent
        side="bottom"
        className="h-[92dvh] max-h-[92dvh] p-0 sm:mx-auto sm:max-w-2xl sm:rounded-t-2xl"
        dir="rtl"
      >
        <SheetHeader className="border-b border-border p-4">
          <SheetTitle>הודעות מנהל</SheetTitle>
          <SheetDescription>
            התכתבות קצרה עם המנהל עבור הסשן הפעיל.
          </SheetDescription>
        </SheetHeader>

        <div className="grid h-[calc(92dvh-96px)] grid-cols-1 overflow-hidden md:grid-cols-[260px_minmax(0,1fr)]">
          <div className="border-b border-border p-3 md:border-b-0 md:border-l">
            {error ? <ChatErrorState onRetry={loadThreads} message={error} /> : null}
            <ConversationList
              threads={threads}
              selectedId={selectedThread?.id ?? null}
              onSelect={setSelectedThread}
              isLoading={isLoading}
              variant="worker"
            />
            {!selectedThread ? (
              <div className="mt-3 space-y-2">
                <Textarea
                  value={newMessage}
                  onChange={(event) => setNewMessage(event.target.value)}
                  placeholder="כתוב הודעה למנהל..."
                  className="min-h-[80px] text-right"
                />
                <Button
                  type="button"
                  className="w-full min-h-11"
                  disabled={!newMessage.trim() || !sessionId}
                  onClick={() => void startThread()}
                >
                  פתח שיחה
                </Button>
              </div>
            ) : null}
          </div>

          <div className="flex min-h-0 flex-col">
            <MessageThread
              thread={selectedThread}
              messages={messages}
              isLoading={false}
              mode="worker"
            />
            <MessageComposer
              disabled={!selectedThread || selectedThread.status === "closed"}
              placeholder="כתוב תשובה למנהל..."
              onSend={send}
              quickReplies={QUICK_REPLIES}
            />
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
