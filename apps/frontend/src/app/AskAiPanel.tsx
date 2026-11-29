/**
 * "Ask AI" side bar — your own assistant, with saved sessions (like chats with
 * an assistant) and a model picker per session. It can use every enabled AI
 * action (e.g. MailerLite open rates) and, if you tick it, read the open chat.
 * Nothing here is sent to customers.
 */
import { useEffect, useRef, useState } from 'react';
import { History, Plus, SendHorizontal, Sparkles, Trash2 } from 'lucide-react';
import { api } from '../api/client';
import { useAppData } from './AppData';
import { CloseButton, formatWhen } from './ui';

interface Msg {
  role: 'user' | 'assistant';
  content: string;
  actions?: Array<{ action: string; ok: boolean; error?: string }>;
}

interface SessionRow {
  id: string;
  title: string;
  model: string | null;
  conversationId: string | null;
  updatedAt: string;
  preview: string;
  count: number;
}

interface Session extends SessionRow {
  messages: Msg[];
}

export function AskAiPanel({ conversationId, onClose }: { conversationId: string | null; onClose: () => void }) {
  const { models, settings } = useAppData();
  const [view, setView] = useState<'chat' | 'history'>('chat');
  const [sessions, setSessions] = useState<SessionRow[] | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [model, setModel] = useState<string>('');
  const [useChat, setUseChat] = useState(true);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const loadSessions = () =>
    api<{ sessions: SessionRow[] }>('/api/ai/sessions')
      .then((r) => setSessions(r.sessions))
      .catch(() => setSessions([]));

  useEffect(() => {
    void loadSessions();
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [session?.messages.length, busy]);

  function newSession() {
    setSession(null);
    setModel('');
    setError(null);
    setView('chat');
  }

  async function openSession(id: string) {
    setError(null);
    const r = await api<{ session: Session }>(`/api/ai/sessions/${id}`);
    setSession(r.session);
    setModel(r.session.model ?? '');
    setUseChat(Boolean(r.session.conversationId));
    setView('chat');
  }

  async function removeSession(id: string) {
    setSessions((p) => p?.filter((s) => s.id !== id) ?? null);
    if (session?.id === id) newSession();
    await api(`/api/ai/sessions/${id}`, { method: 'DELETE' }).catch(() => undefined);
  }

  async function changeModel(m: string) {
    setModel(m);
    if (session) await api(`/api/ai/sessions/${session.id}`, { method: 'PATCH', body: { model: m || null } }).catch(() => undefined);
  }

  async function ask(e?: React.FormEvent) {
    e?.preventDefault();
    const q = text.trim();
    if (!q || busy) return;
    setText('');
    setBusy(true);
    setError(null);
    let s = session;
    try {
      if (!s) {
        const r = await api<{ session: Session }>('/api/ai/sessions', {
          method: 'POST',
          body: { model: model || null, conversationId: useChat ? conversationId : null },
        });
        s = r.session;
      } else if ((useChat ? conversationId : null) !== s.conversationId) {
        await api(`/api/ai/sessions/${s.id}`, { method: 'PATCH', body: { conversationId: useChat ? conversationId : null } });
      }
      // Show the question right away.
      setSession({ ...s, messages: [...s.messages, { role: 'user', content: q }] });
      const r = await api<{ session: Session }>(`/api/ai/sessions/${s.id}/messages`, { method: 'POST', body: { content: q } });
      setSession(r.session);
      void loadSessions();
    } catch (err) {
      setError((err as Error).message);
      if (s) setSession(s);
      setText(q);
    } finally {
      setBusy(false);
    }
  }

  const messages = session?.messages ?? [];
  const defaultModel = settings?.ai.model ?? '';

  return (
    <aside className="flex w-[400px] shrink-0 flex-col border-l border-black/10 bg-[#f0f2f5]">
      <header className="flex h-[52px] items-center gap-2 border-b border-black/10 bg-[#f0f2f5] px-3">
        <Sparkles size={18} className="text-brand-link" />
        <span className="flex-1 truncate font-medium text-ink">{view === 'history' ? 'AI sessions' : session?.title ?? 'Ask AI'}</span>
        <button type="button" title="New session" onClick={newSession} className="flex h-8 w-8 items-center justify-center rounded-full text-ink-muted hover:bg-black/5 hover:text-ink">
          <Plus size={19} />
        </button>
        <button
          type="button"
          title="Sessions"
          onClick={() => setView((v) => (v === 'history' ? 'chat' : 'history'))}
          className={'flex h-8 w-8 items-center justify-center rounded-full hover:bg-black/5 ' + (view === 'history' ? 'bg-black/10 text-brand-primary' : 'text-ink-muted hover:text-ink')}
        >
          <History size={18} />
        </button>
        <CloseButton onClick={onClose} />
      </header>

      {view === 'history' ? (
        <div className="scroll-thin flex-1 overflow-y-auto bg-white">
          {!sessions && <div className="p-6 text-center text-sm text-ink-muted">Loading…</div>}
          {sessions && sessions.length === 0 && <div className="p-6 text-center text-sm text-ink-muted">No saved sessions yet.</div>}
          <ul>
            {sessions?.map((s) => (
              <li key={s.id} className={'group flex items-start gap-2 border-b border-black/[0.05] px-4 py-3 hover:bg-[#f5f6f6] ' + (session?.id === s.id ? 'bg-[#f0f2f5]' : '')}>
                <button type="button" className="min-w-0 flex-1 text-left" onClick={() => void openSession(s.id)}>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-sm font-medium text-ink">{s.title}</span>
                    <span className="shrink-0 text-[11px] text-ink-muted">{formatWhen(new Date(s.updatedAt))}</span>
                  </div>
                  <div dir="auto" className="truncate text-xs text-ink-muted">
                    {s.preview || 'Empty'}
                  </div>
                  {s.model && <div className="mt-0.5 text-[10px] text-brand-link">{s.model}</div>}
                </button>
                <button type="button" title="Delete" onClick={() => void removeSession(s.id)} className="mt-0.5 text-ink-muted opacity-0 hover:text-red-600 group-hover:opacity-100">
                  <Trash2 size={15} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <>
          <div className="flex items-center gap-2 border-b border-black/10 bg-white px-3 py-2 text-xs text-ink-muted">
            <span>Model</span>
            <select
              value={model}
              onChange={(e) => void changeModel(e.target.value)}
              className="min-w-0 flex-1 rounded-md border border-black/10 bg-white px-2 py-1 text-xs text-ink focus:border-brand-primary focus:outline-none"
            >
              <option value="">Default ({defaultModel})</option>
              {models.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>
          {conversationId && (
            <label className="flex items-center gap-2 border-b border-black/10 bg-white px-3 py-2 text-xs text-ink-muted">
              <input type="checkbox" checked={useChat} onChange={(e) => setUseChat(e.target.checked)} className="accent-[#128C7E]" />
              Let the AI read the open chat
            </label>
          )}
          <div className="chat-canvas scroll-thin flex-1 overflow-y-auto px-3 py-3">
            {messages.length === 0 && !busy && (
              <div className="mt-4 rounded-xl bg-white/95 p-4 text-sm text-ink-muted shadow-sm">
                Ask anything. The AI can use your actions (Settings → AI actions). For example:
                <ul className="mt-2 list-disc space-y-0.5 pl-5 text-ink">
                  <li>What was the open rate of the last newsletter?</li>
                  <li>Summarise this chat in three lines.</li>
                  <li>Write a polite reply offering Sunday at 10:00.</li>
                </ul>
              </div>
            )}
            <div className="flex flex-col gap-2">
              {messages.map((m, i) => (
                <div key={i} className={'flex ' + (m.role === 'user' ? 'justify-end' : 'justify-start')}>
                  <div className={'max-w-[88%] rounded-lg px-3 py-2 text-sm shadow-sm ' + (m.role === 'user' ? 'rounded-tr-none bg-chat-out' : 'rounded-tl-none bg-chat-in')}>
                    {m.actions && m.actions.length > 0 && (
                      <div className="mb-1 text-[10px] text-ink-muted">
                        {m.actions.map((a) => `${a.ok ? '✓' : '✗'} ${a.action}`).join(' · ')}
                      </div>
                    )}
                    <div dir="auto" className="whitespace-pre-wrap break-words text-ink">
                      {m.content}
                    </div>
                  </div>
                </div>
              ))}
              {busy && <div className="w-fit animate-pulse rounded-lg bg-white px-3 py-2 text-sm text-ink-muted shadow-sm">Thinking…</div>}
              {error && <div className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
              <div ref={endRef} />
            </div>
          </div>
          <form onSubmit={(e) => void ask(e)} className="flex items-end gap-2 bg-[#f0f2f5] px-3 py-2.5">
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void ask();
                }
              }}
              rows={1}
              placeholder="Ask…"
              className="max-h-32 flex-1 resize-none rounded-lg border border-transparent bg-white px-3 py-2 text-sm focus:border-brand-primary focus:outline-none"
            />
            <button type="submit" disabled={busy || !text.trim()} className="mb-1 shrink-0 text-brand-link disabled:opacity-40" title="Ask">
              <SendHorizontal size={22} />
            </button>
          </form>
        </>
      )}
    </aside>
  );
}
