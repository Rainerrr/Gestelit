"use client";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import { ArrowRight, Network, Pin, Plus, Search, Trash2, List } from "lucide-react";
import { PortalGate } from "@/contexts/PortalContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { cn } from "@/lib/utils";
import { hebrewTimestamp } from "@/lib/format/hebrew";
import {
  ABOUT_ME_TITLE,
  MEMORY_KINDS,
  MEMORY_KIND_LABELS,
  slugify,
  type MemoryGraph,
  type MemoryKind,
  type MemoryPage,
  type MemoryPageIndex,
} from "@/lib/ai/memory/core";
import { MemoryMarkdown } from "./_components/memory-markdown";
import { MemoryGraphView } from "./_components/memory-graph";
import { KIND_DOT_BG, KIND_SINGULAR } from "./_components/memory-kinds";

type PageDetail = {
  page: MemoryPage;
  links: Array<{ title: string; slug: string; exists: boolean }>;
  backlinks: Array<{ id: string; title: string; kind: MemoryKind }>;
};

const PRIMARY =
  "inline-flex h-9 items-center justify-center gap-2 rounded-md bg-blue-700 px-4 text-sm font-medium text-white transition-colors hover:bg-blue-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50";
const FIELD = "focus-visible:ring-blue-600";

const ERRORS: Record<string, string> = {
  MEMORY_TITLE_REQUIRED: "צריך לתת לדף שם.",
  MEMORY_TITLE_TAKEN: "כבר יש דף בשם הזה.",
  MEMORY_SECRET_REFUSED: "לא שומרים בזיכרון סיסמאות, קודים או מפתחות.",
  MEMORY_FULL: "הזיכרון מלא. מחקו כמה דפים ונסו שוב.",
  MEMORY_NOT_FOUND: "הדף לא נמצא. ייתכן שנמחק.",
  UNAUTHORIZED: "החיבור הסתיים. התחברו מחדש.",
};

const call = async <T,>(url: string, init?: RequestInit): Promise<T> => {
  const response = await fetch(url, { cache: "no-store", ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof data.error === "string" ? data.error : "MEMORY_UNAVAILABLE");
  return data as T;
};
const errorText = (error: unknown) => ERRORS[error instanceof Error ? error.message : ""] ?? "לא הצלחנו להשלים את הפעולה. נסו שוב בעוד רגע.";

const MemoryWorkspace = () => {
  const [pages, setPages] = useState<MemoryPageIndex[]>([]);
  const [graph, setGraph] = useState<MemoryGraph>({ nodes: [], edges: [] });
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [view, setView] = useState<"list" | "graph">("list");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<PageDetail | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({ title: "", body: "", kind: "topic" as MemoryKind });
  const [busy, setBusy] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [newPage, setNewPage] = useState({ title: "", kind: "topic" as MemoryKind });
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmWipe, setConfirmWipe] = useState(false);

  const loadIndex = useCallback(async () => {
    try {
      const data = await call<{ pages: MemoryPageIndex[]; graph: MemoryGraph }>("/api/account/memory");
      setPages(data.pages);
      setGraph(data.graph);
    } catch (error) {
      setMessage(errorText(error));
    } finally {
      setLoading(false);
    }
  }, []);

  const loadPage = useCallback(async (id: string) => {
    try {
      setDetail(await call<PageDetail>(`/api/account/memory/${id}`));
      setSelectedId(id);
      setEditing(false);
    } catch (error) {
      setMessage(errorText(error));
    }
  }, []);

  useEffect(() => {
    void loadIndex();
  }, [loadIndex]);

  const existing = useMemo(() => new Set(pages.map((page) => page.slug)), [pages]);
  const groups = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    const visible = pages.filter((page) => !needle || [page.title, ...page.aliases].some((name) => name.toLowerCase().includes(needle)));
    return MEMORY_KINDS.map((kind) => ({
      kind,
      pages: visible.filter((page) => page.kind === kind).sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.title.localeCompare(b.title, "he")),
    })).filter((group) => group.pages.length);
  }, [pages, filter]);

  const handleOpenTitle = (title: string) => {
    const found = pages.find((page) => page.slug === slugify(title));
    if (found) {
      void loadPage(found.id);
      setView("list");
      return;
    }
    setNewPage({ title, kind: "topic" });
    setNewOpen(true);
  };

  const handleCreate = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      const data = await call<{ page: MemoryPage }>("/api/account/memory", { method: "POST", body: JSON.stringify(newPage) });
      setNewOpen(false);
      await loadIndex();
      await loadPage(data.page.id);
      setDraft({ title: data.page.title, body: data.page.body, kind: data.page.kind });
      setEditing(true);
      setMessage(null);
    } catch (error) {
      setMessage(errorText(error));
    } finally {
      setBusy(false);
    }
  };

  const handleStartEdit = () => {
    if (!detail) return;
    setDraft({ title: detail.page.title, body: detail.page.body, kind: detail.page.kind });
    setEditing(true);
  };

  const handleSave = async () => {
    if (!detail) return;
    setBusy(true);
    try {
      await call(`/api/account/memory/${detail.page.id}`, { method: "PATCH", body: JSON.stringify(draft) });
      await Promise.all([loadIndex(), loadPage(detail.page.id)]);
      setMessage(null);
    } catch (error) {
      setMessage(errorText(error));
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePin = async (pinned: boolean) => {
    if (!detail) return;
    try {
      await call(`/api/account/memory/${detail.page.id}`, { method: "PATCH", body: JSON.stringify({ pinned }) });
      await Promise.all([loadIndex(), loadPage(detail.page.id)]);
    } catch (error) {
      setMessage(errorText(error));
    }
  };

  const handleDelete = async () => {
    if (!detail) return;
    setBusy(true);
    try {
      await call(`/api/account/memory/${detail.page.id}`, { method: "DELETE" });
      setDetail(null);
      setSelectedId(null);
      await loadIndex();
    } catch (error) {
      setMessage(errorText(error));
    } finally {
      setBusy(false);
      setConfirmDelete(false);
    }
  };

  const handleWipe = async () => {
    setBusy(true);
    try {
      await call("/api/account/memory", { method: "DELETE", body: JSON.stringify({ confirm: "wipe" }) });
      setDetail(null);
      setSelectedId(null);
      await loadIndex();
    } catch (error) {
      setMessage(errorText(error));
    } finally {
      setBusy(false);
      setConfirmWipe(false);
    }
  };

  const pageList = (
    <nav aria-label="דפי הזיכרון" className="min-w-0 space-y-4">
      <div className="relative">
        <Search aria-hidden className="pointer-events-none absolute right-3 top-2.5 h-4 w-4 text-muted-foreground" />
        <Input value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="חיפוש דף" aria-label="חיפוש דף לפי שם" className={cn("pr-9", FIELD)} />
      </div>
      {loading && <p role="status" className="text-sm text-muted-foreground">טוען את הזיכרון…</p>}
      {!loading && !pages.length && (
        <p className="text-sm leading-6 text-muted-foreground">
          הזיכרון ריק. אפשר לכתוב לעוזר בצ׳אט &quot;תזכור ש…&quot; או ליצור דף כאן. כדאי להתחיל בדף &quot;{ABOUT_ME_TITLE}&quot;: איך את או אתה אוהבים לקבל תשובות, וברירות מחדל שחוזרות בעבודה.
        </p>
      )}
      {groups.map((group) => (
        <section key={group.kind} aria-labelledby={`kind-${group.kind}`}>
          <h2 id={`kind-${group.kind}`} className="mb-1 flex items-center justify-between px-2 text-xs font-medium text-muted-foreground">
            <span>{MEMORY_KIND_LABELS[group.kind]}</span>
            <span className="tabular-nums">{group.pages.length}</span>
          </h2>
          <ul className="space-y-0.5">
            {group.pages.map((page) => (
              <li key={page.id}>
                <button
                  type="button"
                  onClick={() => void loadPage(page.id)}
                  aria-current={selectedId === page.id ? "page" : undefined}
                  className={cn(
                    "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-right text-sm hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600",
                    selectedId === page.id && "bg-slate-100 font-medium",
                  )}
                >
                  <span aria-hidden className={cn("h-2 w-2 shrink-0 rounded-full", KIND_DOT_BG[page.kind])} />
                  <span className="min-w-0 flex-1 truncate">{page.title}</span>
                  {page.pinned && <Pin aria-label="נעוץ" className="h-3.5 w-3.5 shrink-0 text-slate-500" />}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </nav>
  );

  const pageView = detail && (
    <article className="min-w-0 space-y-5" aria-labelledby="memory-page-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          {editing ? (
            <Input value={draft.title} maxLength={120} onChange={(event) => setDraft({ ...draft, title: event.target.value })} aria-label="שם הדף" className={cn("text-lg font-semibold", FIELD)} />
          ) : (
            <h2 id="memory-page-title" className="text-lg font-semibold [overflow-wrap:anywhere]">
              {detail.page.title}
            </h2>
          )}
          <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden className={cn("h-2 w-2 rounded-full", KIND_DOT_BG[detail.page.kind])} />
              {KIND_SINGULAR[detail.page.kind]}
            </span>
            <span>·</span>
            <span>עודכן {hebrewTimestamp(detail.page.updated_at)}</span>
            {detail.page.aliases.length > 0 && (
              <>
                <span>·</span>
                <span>שמות נוספים: {detail.page.aliases.join(", ")}</span>
              </>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {editing ? (
            <>
              <button type="button" className={PRIMARY} disabled={busy} onClick={() => void handleSave()}>
                שמירה
              </button>
              <Button type="button" variant="outline" disabled={busy} onClick={() => setEditing(false)}>
                ביטול
              </Button>
            </>
          ) : (
            <>
              <Button type="button" variant="outline" onClick={handleStartEdit}>
                עריכה
              </Button>
              <Button type="button" variant="outline" size="icon" aria-label="מחיקת הדף" onClick={() => setConfirmDelete(true)}>
                <Trash2 className="text-slate-600" />
              </Button>
            </>
          )}
        </div>
      </div>

      {editing ? (
        <div className="space-y-3">
          <label className="block text-sm">
            <span className="mb-1 block text-muted-foreground">סוג הדף</span>
            <select
              value={draft.kind}
              onChange={(event) => setDraft({ ...draft, kind: event.target.value as MemoryKind })}
              className="h-9 w-full max-w-xs rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
            >
              {MEMORY_KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {KIND_SINGULAR[kind]}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-muted-foreground">תוכן</span>
            <Textarea value={draft.body} maxLength={6000} rows={14} onChange={(event) => setDraft({ ...draft, body: event.target.value })} className={cn("leading-6", FIELD)} />
          </label>
          <p className="text-xs leading-5 text-muted-foreground">
            שורה שמתחילה ב־&quot;- &quot; היא פריט ברשימה. קישור לדף אחר: [[שם הדף]]. אין לשמור כאן סיסמאות או פרטים אישיים של עובדים אחרים.
          </p>
        </div>
      ) : (
        <MemoryMarkdown body={detail.page.body} existing={existing} onOpenLink={handleOpenTitle} />
      )}

      <div className="flex items-center justify-between gap-3 border-t border-border pt-4">
        <div>
          <p className="text-sm font-medium">נעוץ</p>
          <p className="text-xs text-muted-foreground">דף נעוץ מצורף לכל שאלה לעוזר.</p>
        </div>
        <Switch checked={detail.page.pinned} onCheckedChange={(value) => void handleTogglePin(value)} aria-label="נעיצת הדף" className="data-[state=checked]:bg-blue-700" />
      </div>

      <section aria-labelledby="links-title" className="border-t border-border pt-4">
        <h3 id="links-title" className="mb-2 text-sm font-medium">
          מקושר מהדף הזה
        </h3>
        {detail.links.length ? (
          <ul className="flex flex-wrap gap-2">
            {detail.links.map((link) => (
              <li key={link.slug}>
                <button
                  type="button"
                  onClick={() => handleOpenTitle(link.title)}
                  className={cn(
                    "rounded-md border px-2 py-1 text-xs hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600",
                    link.exists ? "border-border text-blue-700" : "border-dashed border-slate-300 text-slate-500",
                  )}
                >
                  {link.title}
                  {!link.exists && " · טרם נכתב"}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">אין קישורים. אפשר לקשר דף עם [[שם הדף]].</p>
        )}
      </section>
      <section aria-labelledby="backlinks-title" className="border-t border-border pt-4">
        <h3 id="backlinks-title" className="mb-2 text-sm font-medium">
          דפים שמקשרים לכאן
        </h3>
        {detail.backlinks.length ? (
          <ul className="flex flex-wrap gap-2">
            {detail.backlinks.map((link) => (
              <li key={link.id}>
                <button
                  type="button"
                  onClick={() => void loadPage(link.id)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-xs text-blue-700 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                >
                  <span aria-hidden className={cn("h-1.5 w-1.5 rounded-full", KIND_DOT_BG[link.kind])} />
                  {link.title}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">אף דף לא מקשר לכאן עדיין.</p>
        )}
      </section>
    </article>
  );

  return (
    <main dir="rtl" className="mx-auto min-h-dvh max-w-6xl space-y-5 px-4 py-6 sm:px-6">
      <Link href="/account" className="inline-flex items-center gap-1 text-sm text-blue-700 hover:underline">
        <ArrowRight className="h-4 w-4" aria-hidden />
        החשבון שלי
      </Link>
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-border pb-4">
        <div>
          <h1 className="text-2xl font-semibold">הזיכרון שלי</h1>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-muted-foreground">
            מה שהעוזר זוכר עליך ועל העבודה שלך: העדפות, ברירות מחדל ומידע על לקוחות וספקים. רק לך יש גישה לזיכרון הזה, ואפשר לערוך או למחוק כל דבר.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="תצוגה" className="inline-flex rounded-md border border-border p-0.5">
            <button
              type="button"
              aria-pressed={view === "list"}
              onClick={() => setView("list")}
              className={cn("inline-flex h-8 items-center gap-1.5 rounded px-3 text-sm", view === "list" ? "bg-slate-100 font-medium" : "text-muted-foreground hover:bg-slate-50")}
            >
              <List className="h-4 w-4" aria-hidden />
              דפים
            </button>
            <button
              type="button"
              aria-pressed={view === "graph"}
              onClick={() => setView("graph")}
              className={cn("inline-flex h-8 items-center gap-1.5 rounded px-3 text-sm", view === "graph" ? "bg-slate-100 font-medium" : "text-muted-foreground hover:bg-slate-50")}
            >
              <Network className="h-4 w-4" aria-hidden />
              מפה
            </button>
          </div>
          <button
            type="button"
            className={PRIMARY}
            onClick={() => {
              setNewPage({ title: "", kind: "topic" });
              setNewOpen(true);
            }}
          >
            <Plus className="h-4 w-4" aria-hidden />
            דף חדש
          </button>
        </div>
      </header>

      {message && (
        <p role="alert" className="flex items-center gap-2 text-sm text-red-700">
          <span aria-hidden className="h-2 w-2 rounded-full bg-red-600" />
          {message}
        </p>
      )}

      {view === "graph" ? (
        <section aria-label="מפת הזיכרון" className="rounded-lg border border-border bg-card p-3 sm:p-4">
          <MemoryGraphView graph={graph} selectedSlug={detail?.page.slug ?? null} onOpen={handleOpenTitle} />
        </section>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[260px_minmax(0,1fr)]">
          <div className={cn(detail && "hidden lg:block")}>{pageList}</div>
          <div className={cn("min-w-0 rounded-lg border border-border bg-card p-4 sm:p-5", !detail && "hidden lg:block")}>
            {detail ? (
              <>
                <button type="button" onClick={() => { setDetail(null); setSelectedId(null); }} className="mb-3 inline-flex items-center gap-1 text-sm text-blue-700 lg:hidden">
                  <ArrowRight className="h-4 w-4" aria-hidden />
                  כל הדפים
                </button>
                {pageView}
              </>
            ) : (
              <p className="text-sm text-muted-foreground">בחרו דף מהרשימה כדי לקרוא או לערוך אותו.</p>
            )}
          </div>
        </div>
      )}

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4 text-xs text-muted-foreground">
        <span>
          {pages.length} דפים · העוזר מוסיף לכאן כשמבקשים ממנו לזכור משהו, ואומר &quot;שמרתי בזיכרון&quot;.
        </span>
        <Button type="button" variant="outline" size="sm" disabled={!pages.length} onClick={() => setConfirmWipe(true)} className="text-red-700">
          מחיקת כל הזיכרון
        </Button>
      </footer>

      <Dialog open={newOpen} onOpenChange={setNewOpen}>
        <DialogContent dir="rtl" className="sm:max-w-md">
          <form onSubmit={(event) => void handleCreate(event)} className="space-y-4">
            <DialogHeader>
              <DialogTitle>דף חדש</DialogTitle>
              <DialogDescription>לדוגמה: שם של לקוח, ספק, סוג נייר, או &quot;{ABOUT_ME_TITLE}&quot;.</DialogDescription>
            </DialogHeader>
            <label className="block text-sm">
              <span className="mb-1 block text-muted-foreground">שם הדף</span>
              <Input autoFocus required maxLength={120} value={newPage.title} onChange={(event) => setNewPage({ ...newPage, title: event.target.value })} className={FIELD} />
            </label>
            <label className="block text-sm">
              <span className="mb-1 block text-muted-foreground">סוג הדף</span>
              <select
                value={newPage.kind}
                onChange={(event) => setNewPage({ ...newPage, kind: event.target.value as MemoryKind })}
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
              >
                {MEMORY_KINDS.map((kind) => (
                  <option key={kind} value={kind}>
                    {KIND_SINGULAR[kind]}
                  </option>
                ))}
              </select>
            </label>
            <DialogFooter className="gap-2">
              <button type="submit" className={PRIMARY} disabled={busy || !newPage.title.trim()}>
                יצירה
              </button>
              <Button type="button" variant="outline" onClick={() => setNewOpen(false)}>
                ביטול
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent dir="rtl">
          <AlertDialogHeader>
            <AlertDialogTitle>למחוק את הדף &quot;{detail?.page.title}&quot;?</AlertDialogTitle>
            <AlertDialogDescription>העוזר לא יזכור יותר את מה שכתוב בו. קישורים מדפים אחרים יישארו כדף שטרם נכתב.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2">
            <AlertDialogAction disabled={busy} onClick={(event) => { event.preventDefault(); void handleDelete(); }} className="bg-red-700 text-white hover:bg-red-800">
              מחיקה
            </AlertDialogAction>
            <AlertDialogCancel>ביטול</AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmWipe} onOpenChange={setConfirmWipe}>
        <AlertDialogContent dir="rtl">
          <AlertDialogHeader>
            <AlertDialogTitle>למחוק את כל הזיכרון?</AlertDialogTitle>
            <AlertDialogDescription>
              כל {pages.length} הדפים יימחקו לצמיתות, והעוזר יתחיל לזכור מחדש. אי אפשר לבטל את הפעולה.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2">
            <AlertDialogAction disabled={busy} onClick={(event) => { event.preventDefault(); void handleWipe(); }} className="bg-red-700 text-white hover:bg-red-800">
              מחיקת הכל
            </AlertDialogAction>
            <AlertDialogCancel>ביטול</AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </main>
  );
};

export default function AccountMemoryPage() {
  return (
    <PortalGate>
      <MemoryWorkspace />
    </PortalGate>
  );
}
