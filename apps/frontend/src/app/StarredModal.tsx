/**
 * Starred messages across all chats — shown in the left side bar, grouped by
 * customer (each group folds open / closed). Click a message to jump to it.
 */
import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, Star, X } from 'lucide-react';
import { api } from '../api/client';
import { formatWhen } from './ui';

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
    setItems((p) => p?.filter((x) => x.id !== id) ?? null);
    await api(`/api/messages/${id}`, { method: 'PATCH', body: { isStarred: false } }).catch(() => undefined);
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
          <section key={g.conversationId} className="border-b border-black/[0.06]">
            <button
              type="button"
              onClick={() => toggle(g.conversationId)}
              aria-expanded={open}
              className="sticky top-0 z-[1] flex w-full items-center gap-3 bg-[#f7f8f8] px-4 py-2 text-left hover:bg-[#f0f2f5]"
            >
              <span className="min-w-0 flex-1 truncate text-[15px] text-ink">{g.contactName}</span>
              <span className="rounded-full bg-black/[0.06] px-2 py-0.5 text-[11px] tabular-nums text-ink-muted">{g.items.length}</span>
              <ChevronDown size={18} className={'shrink-0 text-ink-muted transition-transform ' + (open ? 'rotate-180' : '')} />
            </button>
            {open && (
              <ul>
                {g.items.map((m) => (
                  <li key={m.id} className="group relative border-t border-black/[0.04] hover:bg-[#f5f6f6]">
                    <button type="button" className="block w-full py-2.5 pl-6 pr-10 text-left" onClick={() => onOpen(m.conversationId, m.id)}>
                      <div className="flex items-center justify-between text-xs text-ink-muted">
                        <span>{m.direction === 'outbound' ? 'You' : g.contactName}</span>
                        <span className="shrink-0">{formatWhen(new Date(m.sentAt))}</span>
                      </div>
                      <div dir="auto" className="mt-0.5 line-clamp-3 whitespace-pre-wrap break-words text-sm text-ink">
                        {m.body || (m.mediaName ? `📎 ${m.mediaName}` : `[${m.type}]`)}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => void unstar(m.id)}
                      title="Unstar"
                      aria-label="Unstar"
                      className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full text-ink-muted opacity-0 transition hover:bg-black/5 hover:text-red-600 focus:opacity-100 group-hover:opacity-100"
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
