/** Starred messages across all chats — shown in the left side bar; click one to jump to it. */
import { useEffect, useState } from 'react';
import { Star } from 'lucide-react';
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

export function StarredList({ onOpen }: { onOpen: (conversationId: string, messageId: string) => void }) {
  const [items, setItems] = useState<StarredItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ starred: StarredItem[] }>('/api/messages/starred')
      .then((r) => setItems(r.starred))
      .catch((e: Error) => setError(e.message));
  }, []);

  async function unstar(id: string) {
    setItems((p) => p?.filter((x) => x.id !== id) ?? null);
    await api(`/api/messages/${id}`, { method: 'PATCH', body: { isStarred: false } }).catch(() => undefined);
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
      <ul>
        {items?.map((m) => (
          <li key={m.id} className="group border-b border-black/[0.05] hover:bg-[#f5f6f6]">
            <button type="button" className="block w-full px-4 pt-3 text-left" onClick={() => onOpen(m.conversationId, m.id)}>
              <div className="flex items-center justify-between text-xs text-ink-muted">
                <span className="truncate font-medium text-brand-primary">
                  {m.direction === 'outbound' ? `You → ${m.contactName}` : m.contactName}
                </span>
                <span className="shrink-0">{formatWhen(new Date(m.sentAt))}</span>
              </div>
              <div dir="auto" className="mt-1 line-clamp-3 whitespace-pre-wrap break-words text-sm text-ink">
                {m.body || (m.mediaName ? `📎 ${m.mediaName}` : `[${m.type}]`)}
              </div>
            </button>
            <button
              type="button"
              onClick={() => void unstar(m.id)}
              className="mb-2 ml-4 mt-1 flex items-center gap-1 text-[11px] text-ink-muted hover:text-red-600"
            >
              <Star size={11} /> Unstar
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
