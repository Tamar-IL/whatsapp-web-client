/**
 * Starred messages across all chats — shown in the left side bar, grouped by
 * customer (each group folds open / closed). Click a message to jump to it.
 */
import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, Star, X } from 'lucide-react';
import { api } from '../api/client';
import { formatWhen } from './ui';
import { useAppData } from './AppData';

interface StarredItem {
  id: string;
  conversationId: string;
  contactName: string;
  body: string | null;
  type: string;
  direction: string;
  mediaName: string | null;
  sentAt: string;
}

interface Group {
  conversationId: string;
  contactName: string;
  items: StarredItem[];
}

export function StarredList({ onOpen }: { onOpen: (conversationId: string, messageId: string) => void }) {
  const { recordUndo } = useAppData();
  const [items, setItems] = useState<StarredItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Groups the user folded closed (all open by default). */
  const [closed, setClosed] = useState<Set<string>>(new Set());

  useEffect(() => {
    api<{ starred: StarredItem[] }>('/api/messages/starred')
      .then((r) => setItems(r.starred))
      .catch((e: Error) => setError(e.message));
  }, []);

  // The list comes newest-star first, so groups keep that order too: the
  // customer starred most recently is on top.
  const groups = useMemo(() => {
    const map = new Map<string, Group>();
    for (const m of items ?? []) {
      const g = map.get(m.conversationId);
      if (g) g.items.push(m);
      else map.set(m.conversationId, { conversationId: m.conversationId, contactName: m.contactName, items: [m] });
    }
    return [...map.values()];
  }, [items]);

  async function unstar(id: string) {
    const all = items;
    setItems((p) => p?.filter((x) => x.id !== id) ?? null);
    try {
      await api(`/api/messages/${id}`, { method: 'PATCH', body: { isStarred: false } });
      recordUndo({
        label: 'Message unstarred',
        undo: () => api(`/api/messages/${id}`, { method: 'PATCH', body: { isStarred: true } }).then(() => setItems(all)),
        redo: () =>
          api(`/api/messages/${id}`, { method: 'PATCH', body: { isStarred: false } }).then(() =>
            setItems((p) => p?.filter((x) => x.id !== id) ?? null),
          ),
      });
    } catch {
      setItems(all);
    }
  }

  function toggle(id: string) {
    setClosed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <div className="scroll-thin min-h-0 flex-1 overflow-y-auto bg-white">
      {error && <div className="p-4 text-sm text-red-700">{error}</div>}
      {!items && !error && <div className="p-6 text-center text-sm text-ink-muted">Loading…</div>}
      {items && items.length === 0 && (
        <div className="flex flex-col items-center gap-2 p-10 text-center text-sm text-ink-muted">
          <Star size={28} strokeWidth={1.5} />
          No starred messages yet. Open a message’s menu and choose Star.
        </div>
      )}
      {groups.map((g) => {
        const open = !closed.has(g.conversationId);
        return (
          <section key={g.conversationId} className="px-3 pt-3">
            {/* Group header: arrow, name, count — on one line */}
            <button
              type="button"
              onClick={() => toggle(g.conversationId)}
              aria-expanded={open}
              className="flex max-w-full items-center gap-1.5 py-1 text-left"
            >
              <ChevronDown size={15} className={'shrink-0 text-ink-muted transition-transform ' + (open ? '' : '-rotate-90')} />
              <span className="truncate text-sm font-medium text-ink">{g.contactName}</span>
              <span className="shrink-0 text-xs tabular-nums text-ink-muted">{g.items.length}</span>
            </button>
            {open && (
              <ul className="ml-[7px] border-l border-black/[0.08]">
                {g.items.map((m) => (
                  <li key={m.id} className="group relative border-b border-black/[0.05] last:border-b-0">
                    {/* One row per message: who · text · time */}
                    <button
                      type="button"
                      onClick={() => onOpen(m.conversationId, m.id)}
                      className="flex w-full items-center gap-2 py-2 pl-3 pr-1 text-left text-sm"
                      title="Go to this message"
                    >
                      <span className="w-8 shrink-0 text-xs text-ink-muted">{m.direction === 'outbound' ? 'You' : 'Them'}</span>
                      <span dir="auto" className="min-w-0 flex-1 truncate text-ink">
                        {m.body?.replace(/\s+/g, ' ') || (m.mediaName ? `📎 ${m.mediaName}` : `[${m.type}]`)}
                      </span>
                      <span className="shrink-0 text-[0.6875rem] tabular-nums text-ink-muted group-hover:invisible">{formatWhen(new Date(m.sentAt))}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void unstar(m.id)}
                      title="Unstar"
                      aria-label="Unstar"
                      className="absolute right-0 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center text-ink-muted opacity-0 transition hover:text-red-600 focus:opacity-100 group-hover:opacity-100"
                    >
                      <X size={13} strokeWidth={2.2} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}
