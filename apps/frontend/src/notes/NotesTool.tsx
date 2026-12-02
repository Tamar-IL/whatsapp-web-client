/**
 * Notes — the site owner's in-page comments, on every page of the site.
 *
 * Rendered only for the logged-in owner (App mounts it inside the logged-in
 * branch); the server also rejects every /api/notes request without the
 * owner's session. Everything the tool draws carries data-notes-ui, which is
 * how "Mark element" mode tells the tool's own UI apart from the page.
 *
 * Mark element: hovering outlines the element under the pointer; clicking it
 * attaches the note there. While marking, pointer / mouse / touch / click /
 * submit and Enter / Space key events are caught in the CAPTURE phase on
 * window and stopped, so the page never reacts to them. Escape cancels.
 *
 * Links: <site><page>#note-<id> opens the panel on that note and outlines its
 * element. The hash is read only here, in the browser.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Check,
  ClipboardCopy,
  Crosshair,
  Download,
  ExternalLink,
  FileText,
  History,
  Link2,
  LocateFixed,
  MessageSquarePlus,
  Pencil,
  RotateCcw,
  StickyNote,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import { copyText } from '../app/ui';
import { buildSelector, describe, findElement, visibleText } from './selector';
import { buildExport, downloadText, groupByPage, noteLink } from './export';
import type { NoteHistoryItem, NoteItem } from './types';

type Draft = { selector: string | null; textHint: string | null; label: string | null };
type Rect = { top: number; left: number; width: number; height: number };

const NOTE_HASH = /^#note-([A-Za-z0-9_-]{1,64})$/;

function rectOf(el: Element): Rect {
  const r = el.getBoundingClientRect();
  return { top: r.top, left: r.left, width: r.width, height: r.height };
}

function inToolUi(t: EventTarget | null): boolean {
  return t instanceof Element && Boolean(t.closest('[data-notes-ui]'));
}

function when(iso: string): string {
  return new Date(iso).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export function NotesTool() {
  const location = useLocation();
  const navigate = useNavigate();
  const currentPage = location.pathname + location.search;

  const [open, setOpen] = useState(false);
  const [view, setView] = useState<'page' | 'site'>('page');
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [openCount, setOpenCount] = useState(0);
  const [marking, setMarking] = useState(false);
  const [hover, setHover] = useState<Rect | null>(null);
  const [flash, setFlash] = useState<Rect | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [draftText, setDraftText] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [focusId, setFocusId] = useState<string | null>(null);
  const [historyFor, setHistoryFor] = useState<string | null>(null);
  const [history, setHistory] = useState<NoteHistoryItem[]>([]);
  const [message, setMessage] = useState<{ text: string; tone: 'ok' | 'warn' } | null>(null);
  const [busy, setBusy] = useState(false);
  /** A note whose element should be outlined once its page is on screen. */
  const pending = useRef<NoteItem | null>(null);
  const flashTimer = useRef<number | null>(null);

  const say = useCallback((text: string, tone: 'ok' | 'warn' = 'ok') => {
    setMessage({ text, tone });
    window.setTimeout(() => setMessage((m) => (m?.text === text ? null : m)), 4500);
  }, []);

  const load = useCallback(async () => {
    try {
      const r = await api<{ notes: NoteItem[]; openCount: number }>('/api/notes');
      setNotes(r.notes);
      setOpenCount(r.openCount);
    } catch {
      // Not the owner / logged out: the tool stays empty (the server refused).
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // ---------- outline an element for a moment ----------
  const outline = useCallback((el: Element) => {
    el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
    const started = performance.now();
    if (flashTimer.current) cancelAnimationFrame(flashTimer.current);
    const follow = () => {
      if (!el.isConnected || performance.now() - started > 2800) {
        setFlash(null);
        flashTimer.current = null;
        return;
      }
      setFlash(rectOf(el));
      flashTimer.current = requestAnimationFrame(follow);
    };
    flashTimer.current = requestAnimationFrame(follow);
  }, []);

  const showNote = useCallback(
    (n: NoteItem) => {
      setFocusId(n.id);
      if (!n.selector) {
        say('This note is about the whole page.');
        return;
      }
      const el = findElement(n.selector, n.textHint);
      if (el) outline(el);
      else say(`The element (${n.label ?? 'element'}) is no longer on this page.`, 'warn');
    },
    [outline, say],
  );

  /** Wait (up to ~4 s) for the page to render the note's element, then outline it. */
  const outlineWhenReady = useCallback(
    (n: NoteItem) => {
      if (!n.selector) {
        setFocusId(n.id);
        return;
      }
      let tries = 0;
      const t = window.setInterval(() => {
        const el = findElement(n.selector, n.textHint);
        if (el || ++tries > 20) {
          window.clearInterval(t);
          setFocusId(n.id);
          if (el) outline(el);
          else say(`The element (${n.label ?? 'element'}) is no longer on this page.`, 'warn');
        }
      }, 200);
    },
    [outline, say],
  );

  // After "Go to page" / a #note- link: outline once we are on that page.
  useEffect(() => {
    const n = pending.current;
    if (n && n.pageUrl === currentPage) {
      pending.current = null;
      outlineWhenReady(n);
    }
  }, [currentPage, outlineWhenReady]);

  // ---------- direct links: #note-<id> (client-side only) ----------
  useEffect(() => {
    const openFromHash = async () => {
      const m = NOTE_HASH.exec(window.location.hash);
      if (!m) return;
      try {
        const r = await api<{ note: NoteItem }>(`/api/notes/${encodeURIComponent(m[1]!)}`);
        setOpen(true);
        setView(r.note.pageUrl === window.location.pathname + window.location.search ? 'page' : 'site');
        setFocusId(r.note.id);
        if (r.note.pageUrl === window.location.pathname + window.location.search) outlineWhenReady(r.note);
        else {
          pending.current = r.note;
          navigate(r.note.pageUrl);
        }
      } catch {
        setOpen(true);
        say('That note no longer exists.', 'warn');
      }
    };
    void openFromHash();
    window.addEventListener('hashchange', openFromHash);
    return () => window.removeEventListener('hashchange', openFromHash);
  }, [navigate, outlineWhenReady, say]);

  // ---------- Mark element mode ----------
  useEffect(() => {
    if (!marking) return;
    let hovered: Element | null = null;

    const stop = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
    };
    const onMove = (e: Event) => {
      const t = e.target;
      if (inToolUi(t) || !(t instanceof Element)) {
        hovered = null;
        setHover(null);
        return;
      }
      hovered = t;
      setHover(rectOf(t));
    };
    const onScroll = () => hovered && setHover(rectOf(hovered));
    // Pointer, mouse, touch and submit never reach the page while marking.
    const swallow = (e: Event) => {
      if (!inToolUi(e.target)) stop(e);
    };
    const onClick = (e: MouseEvent) => {
      if (inToolUi(e.target)) return;
      stop(e);
      const el = e.target instanceof Element ? e.target : null;
      if (!el) return;
      const text = visibleText(el);
      setDraft({ selector: buildSelector(el), textHint: text || null, label: describe(el) });
      setDraftText('');
      setMarking(false);
      setOpen(true);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        stop(e);
        setMarking(false);
        return;
      }
      if ((e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') && !inToolUi(e.target)) stop(e);
    };

    const opts = { capture: true, passive: false } as const;
    const swallowed = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'dblclick', 'auxclick', 'contextmenu', 'touchstart', 'touchend', 'submit'];
    window.addEventListener('pointermove', onMove, opts);
    window.addEventListener('scroll', onScroll, opts);
    window.addEventListener('click', onClick, opts);
    window.addEventListener('keydown', onKey, opts);
    window.addEventListener('keyup', onKey, opts);
    window.addEventListener('keypress', onKey, opts);
    for (const t of swallowed) window.addEventListener(t, swallow, opts);
    const prevCursor = document.body.style.cursor;
    document.body.style.cursor = 'crosshair';
    return () => {
      window.removeEventListener('pointermove', onMove, opts);
      window.removeEventListener('scroll', onScroll, opts);
      window.removeEventListener('click', onClick, opts);
      window.removeEventListener('keydown', onKey, opts);
      window.removeEventListener('keyup', onKey, opts);
      window.removeEventListener('keypress', onKey, opts);
      for (const t of swallowed) window.removeEventListener(t, swallow, opts);
      document.body.style.cursor = prevCursor;
      setHover(null);
    };
  }, [marking]);

  // ---------- CRUD ----------
  async function saveDraft() {
    if (!draft || !draftText.trim() || busy) return;
    setBusy(true);
    try {
      const r = await api<{ note: NoteItem }>('/api/notes', {
        method: 'POST',
        body: {
          text: draftText.trim(),
          pageUrl: currentPage,
          pageTitle: document.title,
          selector: draft.selector,
          textHint: draft.textHint,
          label: draft.label,
          viewportW: window.innerWidth,
          viewportH: window.innerHeight,
        },
      });
      setDraft(null);
      setDraftText('');
      setView('page');
      setFocusId(r.note.id);
      await load();
      say('Note saved');
    } catch (e) {
      say((e as Error).message || 'Could not save the note.', 'warn');
    } finally {
      setBusy(false);
    }
  }

  async function patch(n: NoteItem, body: { text?: string; status?: 'open' | 'fixed' }) {
    try {
      await api(`/api/notes/${n.id}`, { method: 'PATCH', body });
      await load();
      if (historyFor === n.id) void openHistory(n.id, true);
    } catch (e) {
      say((e as Error).message || 'Could not update the note.', 'warn');
    }
  }

  async function remove(n: NoteItem) {
    if (!confirm('Delete this note? (Its history is kept.)')) return;
    try {
      await api(`/api/notes/${n.id}`, { method: 'DELETE' });
      await load();
    } catch (e) {
      say((e as Error).message || 'Could not delete the note.', 'warn');
    }
  }

  async function openHistory(id: string, force = false) {
    if (historyFor === id && !force) {
      setHistoryFor(null);
      return;
    }
    const r = await api<{ history: NoteHistoryItem[] }>(`/api/notes/${id}/history`).catch(() => ({ history: [] }));
    setHistory(r.history);
    setHistoryFor(id);
  }

  function goToPage(n: NoteItem) {
    if (n.pageUrl === currentPage) {
      showNote(n);
      return;
    }
    pending.current = n;
    navigate(n.pageUrl);
  }

  // ---------- export ----------
  const openNotes = useMemo(() => notes.filter((n) => n.status === 'open'), [notes]);

  async function copyAll() {
    if (!openNotes.length) return say('No open notes.', 'warn');
    const ok = await copyText(buildExport(openNotes, 'md'));
    say(ok ? `Copied ${openNotes.length} open note${openNotes.length === 1 ? '' : 's'}` : 'Could not copy.', ok ? 'ok' : 'warn');
  }
  function download(format: 'md' | 'txt') {
    if (!openNotes.length) return say('No open notes.', 'warn');
    const stamp = new Date().toISOString().slice(0, 10);
    downloadText(`notes-${stamp}.${format}`, buildExport(openNotes, format), format === 'md' ? 'text/markdown' : 'text/plain');
  }

  // ---------- render ----------
  const pageNotes = notes.filter((n) => n.pageUrl === currentPage);
  const groups = groupByPage(notes);

  const card = (n: NoteItem) => {
    const editing = editingId === n.id;
    const here = n.pageUrl === currentPage;
    return (
      <li
        key={n.id}
        id={`notes-card-${n.id}`}
        className={
          'rounded-xl border bg-white px-3.5 py-3 shadow-sm transition ' +
          (focusId === n.id ? 'border-brand-action ring-2 ring-brand-action/30' : 'border-black/[0.08]')
        }
      >
        <div className="mb-1.5 flex flex-wrap items-center gap-1.5 text-[0.6875rem]">
          <span className={'rounded-full px-2 py-0.5 font-semibold ' + (n.status === 'open' ? 'bg-brand-action/15 text-brand-primary' : 'bg-black/[0.06] text-ink-muted')}>
            {n.status === 'open' ? 'Open' : 'Fixed'}
          </span>
          <span className="truncate rounded-full bg-black/[0.04] px-2 py-0.5 text-ink-muted" title={n.selector ?? 'Whole page'}>
            {n.label ?? 'Whole page'}
          </span>
          <span className="ml-auto text-ink-muted">{when(n.createdAt)}</span>
        </div>
        {editing ? (
          <>
            <textarea value={editText} onChange={(e) => setEditText(e.target.value)} rows={3} dir="auto" autoFocus className="w-full resize-y rounded-lg border border-gray-300 px-2.5 py-1.5 text-sm focus:border-brand-primary focus:outline-none" />
            <div className="mt-1.5 flex justify-end gap-1.5">
              <button type="button" onClick={() => setEditingId(null)} className="rounded-full px-3 py-1 text-xs text-ink-muted hover:bg-black/5">
                Cancel
              </button>
              <button
                type="button"
                disabled={!editText.trim()}
                onClick={() => void patch(n, { text: editText.trim() }).then(() => setEditingId(null))}
                className="rounded-full bg-brand-primary px-3 py-1 text-xs font-medium text-white disabled:opacity-50"
              >
                Save
              </button>
            </div>
          </>
        ) : (
          <div dir="auto" className={'whitespace-pre-wrap break-words text-sm ' + (n.status === 'fixed' ? 'text-ink-muted line-through decoration-black/20' : 'text-ink')}>
            {n.text}
          </div>
        )}
        <div className="mt-1 text-[0.625rem] text-ink-muted">
          Viewport {n.viewportW}×{n.viewportH}
          {n.updatedAt !== n.createdAt && ` · edited ${when(n.updatedAt)}`}
        </div>
        {!editing && (
          <div className="mt-2 flex flex-wrap gap-0.5">
            {here ? (
              n.selector && <ToolBtn icon={<LocateFixed size={13} />} label="Show" onClick={() => showNote(n)} />
            ) : (
              <ToolBtn icon={<ExternalLink size={13} />} label="Go to page" onClick={() => goToPage(n)} />
            )}
            <ToolBtn icon={<Pencil size={13} />} label="Edit" onClick={() => { setEditingId(n.id); setEditText(n.text); }} />
            {n.status === 'open' ? (
              <ToolBtn icon={<Check size={13} />} label="Fixed" onClick={() => void patch(n, { status: 'fixed' })} />
            ) : (
              <ToolBtn icon={<RotateCcw size={13} />} label="Reopen" onClick={() => void patch(n, { status: 'open' })} />
            )}
            <ToolBtn
              icon={<Link2 size={13} />}
              label="Link"
              onClick={() => void copyText(noteLink(n)).then((ok) => say(ok ? 'Link copied' : 'Could not copy', ok ? 'ok' : 'warn'))}
            />
            <ToolBtn icon={<History size={13} />} label="History" active={historyFor === n.id} onClick={() => void openHistory(n.id)} />
            <ToolBtn icon={<Trash2 size={13} />} label="Delete" danger onClick={() => void remove(n)} />
          </div>
        )}
        {historyFor === n.id && (
          <ol className="mt-2 space-y-1 border-t border-black/[0.06] pt-2 text-[0.6875rem] text-ink-muted">
            {history.map((h) => (
              <li key={h.id} className="flex gap-2">
                <span className="w-24 shrink-0">{when(h.at)}</span>
                <span className="font-medium text-ink">{h.action}</span>
                {h.action === 'edited' && h.snapshot.text && (
                  <span dir="auto" className="truncate">
                    “{h.snapshot.text}”
                  </span>
                )}
              </li>
            ))}
          </ol>
        )}
      </li>
    );
  };

  return (
    <>
      {/* Outlines (never clickable, so they can't be marked themselves) */}
      {marking && hover && <Box rect={hover} tone="hover" />}
      {flash && <Box rect={flash} tone="flash" />}

      {marking && (
        <div data-notes-ui className="fixed left-1/2 top-3 z-[90] flex -translate-x-1/2 items-center gap-3 rounded-full bg-[#111b21] px-4 py-2 text-sm text-white shadow-lg">
          <Crosshair size={16} className="text-brand-action" />
          Click the element to attach a note · Esc to cancel
          <button type="button" onClick={() => setMarking(false)} className="rounded-full px-2 text-white/70 hover:text-white">
            Cancel
          </button>
        </div>
      )}

      {!open && (
        <button
          type="button"
          data-notes-ui
          onClick={() => setOpen(true)}
          title="Notes"
          className="fixed bottom-24 right-5 z-[80] flex h-12 w-12 items-center justify-center rounded-full bg-[#111b21] text-white shadow-lg transition hover:scale-105"
        >
          <StickyNote size={21} strokeWidth={1.9} />
          {openCount > 0 && (
            <span className="absolute -right-1 -top-1 min-w-[20px] rounded-full bg-brand-action px-1.5 text-center text-[0.6875rem] font-bold leading-5 text-white">
              {openCount}
            </span>
          )}
        </button>
      )}

      {open && (
        <aside data-notes-ui className="fixed bottom-0 right-0 top-0 z-[80] flex w-[380px] flex-col border-l border-black/10 bg-[#f0f2f5] shadow-2xl">
          <header className="flex h-[56px] shrink-0 items-center gap-2 bg-[#111b21] px-4 text-white">
            <StickyNote size={18} />
            <span className="flex-1 font-medium">Notes</span>
            <span className="text-xs text-white/70">{openCount} open</span>
            <button type="button" onClick={() => setOpen(false)} title="Close" className="flex h-8 w-8 items-center justify-center rounded-full text-white/80 hover:bg-white/10 hover:text-white">
              <X size={18} />
            </button>
          </header>

          <div className="flex gap-1 border-b border-black/10 bg-white p-2">
            {(['page', 'site'] as const).map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => setView(v)}
                className={'flex-1 rounded-lg py-1.5 text-sm font-medium ' + (view === v ? 'bg-black/[0.06] text-ink' : 'text-ink-muted hover:bg-black/[0.03]')}
              >
                {v === 'page' ? `This page (${pageNotes.length})` : `Whole site (${notes.length})`}
              </button>
            ))}
          </div>

          <div className="flex gap-2 border-b border-black/10 bg-white px-3 py-2">
            <button
              type="button"
              onClick={() => { setDraft(null); setMarking(true); }}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#111b21] py-2 text-sm font-medium text-white hover:opacity-90"
            >
              <Crosshair size={15} /> Mark element
            </button>
            <button
              type="button"
              onClick={() => { setDraft({ selector: null, textHint: null, label: null }); setDraftText(''); }}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-black/15 py-2 text-sm font-medium text-ink hover:bg-black/[0.03]"
            >
              <MessageSquarePlus size={15} /> Whole page
            </button>
          </div>

          {draft && (
            <div className="border-b border-black/10 bg-white px-3 py-3">
              <div className="mb-1.5 text-xs text-ink-muted">
                New note on <span className="font-medium text-ink">{draft.label ?? 'the whole page'}</span>
              </div>
              <textarea
                value={draftText}
                onChange={(e) => setDraftText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void saveDraft();
                }}
                rows={3}
                dir="auto"
                autoFocus
                placeholder="What should change here?"
                className="w-full resize-y rounded-lg border border-gray-300 px-2.5 py-2 text-sm focus:border-brand-primary focus:outline-none"
              />
              <div className="mt-1.5 flex justify-end gap-1.5">
                <button type="button" onClick={() => setDraft(null)} className="rounded-full px-3 py-1.5 text-xs text-ink-muted hover:bg-black/5">
                  Cancel
                </button>
                <button type="button" disabled={!draftText.trim() || busy} onClick={() => void saveDraft()} className="rounded-full bg-brand-primary px-4 py-1.5 text-xs font-medium text-white disabled:opacity-50">
                  {busy ? 'Saving…' : 'Save note'}
                </button>
              </div>
            </div>
          )}

          {message && (
            <div className={'mx-3 mt-2 rounded-lg px-3 py-2 text-xs ' + (message.tone === 'ok' ? 'bg-green-50 text-green-800' : 'bg-amber-50 text-amber-900')}>{message.text}</div>
          )}

          <div className="scroll-thin flex-1 overflow-y-auto px-3 py-3">
            {view === 'page' ? (
              pageNotes.length === 0 ? (
                <Empty text="No notes on this page yet. Use “Mark element” or “Whole page”." />
              ) : (
                <ul className="flex flex-col gap-2">{pageNotes.map(card)}</ul>
              )
            ) : groups.length === 0 ? (
              <Empty text="No notes anywhere yet." />
            ) : (
              groups.map((g) => (
                <section key={g.pageUrl} className="mb-4">
                  <div className="mb-1.5 flex items-baseline gap-2 px-1">
                    <span className="truncate text-sm font-semibold text-ink">{g.pageTitle || g.pageUrl}</span>
                    <span className="truncate text-[0.6875rem] text-ink-muted" dir="ltr">
                      {g.pageUrl}
                    </span>
                    {g.pageUrl === currentPage && <span className="ml-auto shrink-0 text-[0.625rem] font-semibold uppercase text-brand-link">this page</span>}
                  </div>
                  <ul className="flex flex-col gap-2">{g.notes.map(card)}</ul>
                </section>
              ))
            )}
          </div>

          <footer className="flex gap-1.5 border-t border-black/10 bg-white px-3 py-2.5">
            <FooterBtn icon={<ClipboardCopy size={14} />} label="Copy all open" onClick={() => void copyAll()} />
            <FooterBtn icon={<FileText size={14} />} label=".md" onClick={() => download('md')} title="Download open notes as Markdown" />
            <FooterBtn icon={<Download size={14} />} label=".txt" onClick={() => download('txt')} title="Download open notes as text" />
          </footer>
        </aside>
      )}
    </>
  );
}

function Box({ rect, tone }: { rect: Rect; tone: 'hover' | 'flash' }) {
  return (
    <div
      aria-hidden
      style={{ top: rect.top - 3, left: rect.left - 3, width: rect.width + 6, height: rect.height + 6 }}
      className={
        'pointer-events-none fixed z-[85] rounded-md ' +
        (tone === 'hover'
          ? 'border-2 border-dashed border-[#111b21] bg-[#25D366]/10'
          : 'animate-pulse border-[3px] border-[#25D366] shadow-[0_0_0_4px_rgba(37,211,102,0.25)]')
      }
    />
  );
}

function ToolBtn({ icon, label, onClick, danger, active }: { icon: React.ReactNode; label: string; onClick: () => void; danger?: boolean; active?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={
        'flex items-center gap-1 rounded-md px-2 py-1 text-[0.6875rem] transition ' +
        (danger ? 'text-red-600 hover:bg-red-50' : active ? 'bg-black/[0.06] text-ink' : 'text-ink-muted hover:bg-black/[0.05] hover:text-ink')
      }
    >
      {icon}
      {label}
    </button>
  );
}

function FooterBtn({ icon, label, onClick, title }: { icon: React.ReactNode; label: string; onClick: () => void; title?: string }) {
  return (
    <button type="button" onClick={onClick} title={title ?? label} className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-black/10 py-1.5 text-xs font-medium text-ink hover:bg-black/[0.03]">
      {icon}
      {label}
    </button>
  );
}

function Empty({ text }: { text: string }) {
  return <div className="mt-8 px-6 text-center text-sm text-ink-muted">{text}</div>;
}
