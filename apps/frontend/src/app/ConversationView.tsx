/**
 * Conversation view (Phase 3 + media display).
 *
 * Header (avatar, name, 24h window timer, search, chat menu), pinned-messages
 * bar, message bubbles with a per-message menu (reply, copy, star, pin,
 * forward, retry), AI draft bar, realtime append, mark-read on open, input bar
 * and the contact panel.
 */
import { Fragment, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError } from '../api/client';
import { useAppData } from './AppData';
import { isWindowFocused, useWindowFocus } from '../lib/useWindowFocus';
import { ContactPanel, type ConversationDetail } from './ContactPanel';
import { ForwardModal } from './ForwardModal';
import { LabelPicker } from './LabelPicker';
import { Dropdown, IconButton, LabelChip, Modal, RemovableIcon, Toggle, copyText } from './ui';
import {
  Archive,
  ArchiveRestore,
  BellRing,
  Headset,
  ChevronDown,
  ChevronUp,
  Copy,
  CornerUpLeft,
  Download,
  Forward,
  Info,
  Megaphone,
  Moon,
  MailOpen,
  MoreVertical,
  Pin,
  PinOff,
  Printer,
  RotateCw,
  Search,
  Sparkles,
  Star,
  StarOff,
  Tag,
  X,
  UserRound,
  FileUp,
} from 'lucide-react';
import { AiChatPanel } from './AiChatPanel';
import { RingtonePicker, type SettingsSection } from './SettingsModal';
import { useRealtime } from './RealtimeProvider';
import { InputBar } from './InputBar';
import { ScheduledBar } from './ScheduledBar';
import { AudioPlayer } from './AudioPlayer';
import { CopyMediaLinkButton, EmailMediaButton } from './EmailMediaButton';
import { RichText } from '../lib/richText';

export interface ChatMessage {
  id: string;
  clientId?: string | null;
  direction: 'inbound' | 'outbound';
  type: string;
  status: string;
  body: string | null;
  mediaUrl?: string | null;
  mediaMime?: string | null;
  mediaName?: string | null;
  mediaSize?: number | null;
  hasMedia?: boolean;
  sentAt: string;
  replyTo?: { id: string; body: string | null; direction: string; type: string } | null;
  /** Quick-reply button labels shown under this message, as ["Yes", "No"]. */
  buttons?: string[] | null;
  /** Set on a reaction row: the id of the message it reacts to. */
  reactsToId?: string | null;
  /** Reactions others placed ON this message, newest per side. */
  reactions?: MessageReaction[];
  isPinned?: boolean;
  isStarred?: boolean;
  /** Labels put on this message (labels whose type is "messages" or "both"). */
  labels?: Array<{ id: string; name: string; color: string }>;
  /** null = you; 'ai' | 'away' | 'bulk' | 'forward' otherwise. */
  origin?: string | null;
  errorMessage?: string | null;
}

export interface MessageReaction {
  id: string;
  /** Empty string means the reaction was removed. */
  emoji: string;
  direction: string;
  sentAt: string;
}

/** Messages fetched per request. The server caps `limit` at 100. */
const PAGE_SIZE = 100;

/** Types that actually carry a file. Location/reaction/system are text-only. */
const MEDIA_TYPES = new Set(['image', 'video', 'audio', 'voice', 'document']);

/**
 * Local calendar day of a timestamp, as "YYYY-M-D".
 *
 * Built from the LOCAL getters, not from the ISO string: slicing the ISO text
 * would group by UTC day, so anything sent after 03:00 Israel time would be
 * filed under the wrong date — including "today" appearing as yesterday.
 */
function dayKey(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

/** "היום" / "אתמול" / a full date, matching how WhatsApp labels day separators. */
function dayLabel(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  if (dayKey(iso) === dayKey(now.toISOString())) return 'היום';

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (dayKey(iso) === dayKey(yesterday.toISOString())) return 'אתמול';

  // Within the last week, the weekday is easier to place than a numeric date.
  const ageDays = (now.getTime() - d.getTime()) / 86_400_000;
  if (ageDays < 7) {
    return d.toLocaleDateString('he-IL', { weekday: 'long', day: 'numeric', month: 'numeric' });
  }
  return d.toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric', year: 'numeric' });
}

/** Chronological order, with id as the tiebreaker for identical timestamps. */
const bySentAt = (a: ChatMessage, b: ChatMessage): number =>
  a.sentAt === b.sentAt ? a.id.localeCompare(b.id) : a.sentAt < b.sentAt ? -1 : 1;

/**
 * Fold reaction rows onto the messages they react to.
 *
 * A reaction is stored as its own message row, so it arrives both in the history
 * fetch and as a live `message.added` event. Rendering those rows as bubbles
 * would litter the thread with lone emoji, so each is attached to its target
 * instead. A reaction whose target is not loaded is left out until it is.
 *
 * Two sources are merged: `reactions` computed server-side across all pages, and
 * reaction rows sitting in the loaded list (which is how live ones show up).
 * Whichever has the newest `sentAt` wins per (target, side), so replacing an
 * emoji works and a removal — an empty emoji — clears it.
 */
function foldReactions(messages: ChatMessage[]): {
  bubbles: ChatMessage[];
  reactionsByTarget: Map<string, MessageReaction[]>;
} {
  const latest = new Map<string, MessageReaction>();
  const keep = (targetId: string, r: MessageReaction) => {
    const key = `${targetId}:${r.direction}`;
    const prev = latest.get(key);
    if (!prev || prev.sentAt <= r.sentAt) latest.set(key, r);
  };

  for (const m of messages) {
    for (const r of m.reactions ?? []) keep(m.id, r);
  }

  const loadedIds = new Set(messages.map((m) => m.id));
  const bubbles = messages.filter((m) => {
    if (m.type !== 'reaction') return true;
    // A reaction to a message that is not on screen is hidden: without the
    // message it reacts to, a lone emoji tells nothing. It attaches to its
    // bubble as soon as that message is loaded (scrolling up / jumping).
    if (!m.reactsToId || !loadedIds.has(m.reactsToId)) return false;
    keep(m.reactsToId, {
      id: m.id,
      emoji: (m.body ?? '').trim(),
      direction: m.direction,
      sentAt: m.sentAt,
    });
    return false;
  });

  const reactionsByTarget = new Map<string, MessageReaction[]>();
  for (const [key, r] of latest) {
    if (!r.emoji) continue; // removed
    const targetId = key.slice(0, key.lastIndexOf(':'));
    const list = reactionsByTarget.get(targetId);
    if (list) list.push(r);
    else reactionsByTarget.set(targetId, [r]);
  }

  return { bubbles, reactionsByTarget };
}


/** "5h 12m" until the 24h window closes. */
function remaining(closesAt: string | null): string | null {
  if (!closesAt) return null;
  const ms = new Date(closesAt).getTime() - Date.now();
  if (ms <= 0) return null;
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

const ORIGIN_BADGE: Record<string, { label: string; Icon: typeof Headset }> = {
  ai: { label: 'AI', Icon: Headset },
  away: { label: 'Away message', Icon: Moon },
  bulk: { label: 'Bulk send', Icon: Megaphone },
  forward: { label: 'Forwarded', Icon: Forward },
};

interface SearchHit {
  id: string;
  body: string | null;
  mediaName: string | null;
  sentAt: string;
}

interface PinnedItem {
  id: string;
  body: string | null;
  type: string;
  mediaName: string | null;
}

export function ConversationView({
  conversationId,
  jumpTo,
  onJumped,
  onLeave,
  onOpenSettings,
  onOpenChat,
}: {
  conversationId: string | null;
  /** Open another chat (e.g. from a shared contact card). */
  onOpenChat?: (id: string) => void;
  /** A message to scroll to once loaded (from Starred). */
  jumpTo?: string | null;
  onJumped?: () => void;
  /** The open chat was archived — close it. */
  onLeave?: () => void;
  /** Jump to a settings section (e.g. from the AI side bar). */
  onOpenSettings?: (section: SettingsSection) => void;
}) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [detail, setDetail] = useState<ConversationDetail | null>(null);
  const [loading, setLoading] = useState(false);
  /** Which chat the loaded messages belong to (guards jumps against a stale list). */
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [windowOpen, setWindowOpen] = useState(true);
  const [lightbox, setLightbox] = useState<string | null>(null);
  const [replyingTo, setReplyingTo] = useState<ChatMessage | null>(null);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  /** Right side bar: contact info or this chat's AI agent. */
  const [drawer, setDrawer] = useState<'info' | 'ai' | null>(null);
  const showInfo = drawer === 'info';
  const setShowInfo = (v: boolean) => setDrawer(v ? 'info' : null);
  const [showRing, setShowRing] = useState(false);
  const [showLabels, setShowLabels] = useState(false);
  const [forwarding, setForwarding] = useState<ChatMessage | null>(null);
  const [pinned, setPinned] = useState<PinnedItem[]>([]);
  const [pinsOpen, setPinsOpen] = useState(false);
  const [labelsFor, setLabelsFor] = useState<ChatMessage | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQ, setSearchQ] = useState('');
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [hitIdx, setHitIdx] = useState(0);
  const [inject, setInject] = useState<{ text: string; nonce: number } | null>(null);
  const [, setTick] = useState(0);
  const { socket } = useRealtime();
  const { features, toast, recordUndo } = useAppData();
  const bottomRef = useRef<HTMLDivElement>(null);
  const skipAutoScroll = useRef(false);
  const messagesRef = useRef<ChatMessage[]>([]);
  messagesRef.current = messages;

  // Re-render every minute so the window countdown stays current.
  useEffect(() => {
    const t = window.setInterval(() => setTick((n) => n + 1), 60_000);
    return () => window.clearInterval(t);
  }, []);

  // Scroll to + briefly highlight a message (used when clicking a quote box).
  const scrollToMessage = useCallback((id: string) => {
    const el = document.getElementById(`msg-${id}`);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setHighlightedId(id);
    window.setTimeout(() => setHighlightedId((cur) => (cur === id ? null : cur)), 1600);
  }, []);

  /**
   * Jump to any message, even one older than the loaded pages: if it is not
   * on screen yet, load everything from it to the newest message first.
   */
  const jumpToMessage = useCallback(
    async (id: string) => {
      if (!conversationId) return;
      if (!messagesRef.current.some((m) => m.id === id)) {
        try {
          const r = await api<{ messages: ChatMessage[] }>(
            `/api/conversations/${conversationId}/messages?fromId=${encodeURIComponent(id)}`,
          );
          skipAutoScroll.current = true;
          setMessages(r.messages);
          setHasMore(true);
        } catch {
          return;
        }
      }
      window.setTimeout(() => scrollToMessage(id), 80);
    },
    [conversationId, scrollToMessage],
  );

  const loadDetail = useCallback(() => {
    if (!conversationId) return;
    api<{ conversation: ConversationDetail }>(`/api/conversations/${conversationId}`)
      .then((r) => {
        setDetail(r.conversation);
        setWindowOpen(r.conversation.window.open);
      })
      .catch(() => setDetail(null));
  }, [conversationId]);

  const loadPinned = useCallback(() => {
    if (!conversationId) return;
    api<{ pinned: PinnedItem[] }>(`/api/conversations/${conversationId}/pinned`)
      .then((r) => setPinned(r.pinned))
      .catch(() => setPinned([]));
  }, [conversationId]);

  // Reset per-chat UI state when switching conversations.
  useEffect(() => {
    setReplyingTo(null);
    setSearchOpen(false);
    setSearchQ('');
    setHits(null);
    setInject(null);
    setPinsOpen(false);
  }, [conversationId]);

  useEffect(() => {
    if (!conversationId) {
      setMessages([]);
      setDetail(null);
      return;
    }
    setLoading(true);
    loadDetail();
    loadPinned();

    api<{ messages: ChatMessage[] }>(
      `/api/conversations/${conversationId}/messages?limit=${PAGE_SIZE}`,
    )
      .then((r) => {
        setMessages(r.messages);
        setHasMore(r.messages.length === PAGE_SIZE);
      })
      .catch(() => setMessages([]))
      .finally(() => {
        setLoading(false);
        setLoadedFor(conversationId);
      });

    // Opening a chat reads it only if you're looking at the window (not e.g. restored in a background tab).
    if (isWindowFocused()) api(`/api/conversations/${conversationId}/read`, { method: 'POST' }).catch(() => undefined);
  }, [conversationId, loadDetail, loadPinned]);

  // Jump requested from outside (Starred list) once the chat has loaded.
  useEffect(() => {
    if (!jumpTo || loading || !conversationId || loadedFor !== conversationId) return;
    void jumpToMessage(jumpTo).finally(() => onJumped?.());
  }, [jumpTo, loading, loadedFor, conversationId, jumpToMessage, onJumped]);

  useEffect(() => {
    if (!socket || !conversationId) return;
    const onAdded = (data: { conversationId?: string; payload?: Record<string, unknown> }) => {
      if (data.conversationId !== conversationId || !data.payload) return;
      const p = data.payload as Record<string, unknown>;
      // Keyed off the real media types — `type !== 'text'` also caught
      // location/reaction/system, which have no file and rendered as a broken
      // "📎 File" attachment.
      const hasMedia = Boolean(p.hasMedia) || MEDIA_TYPES.has(String(p.type));
      const incoming: ChatMessage = {
        id: String(p.messageId),
        clientId: (p.clientId as string) ?? null,
        direction: p.direction as 'inbound' | 'outbound',
        type: String(p.type),
        status: String(p.status),
        body: (p.body as string) ?? null,
        sentAt: String(p.sentAt),
        hasMedia,
        mediaUrl: hasMedia ? `/api/media/${String(p.messageId)}` : null,
        mediaMime: (p.mediaMime as string) ?? null,
        mediaName: (p.mediaName as string) ?? null,
        replyTo: (p.replyTo as ChatMessage['replyTo']) ?? null,
        buttons: Array.isArray(p.buttons) ? (p.buttons as string[]) : null,
        // Carried through so a live reaction lands on its target bubble; without
        // it the row would sit in the thread as an unattached emoji.
        reactsToId: (p.reactsToId as string) ?? null,
        origin: (p.origin as string) ?? null,
      };
      setMessages((prev) => (prev.some((m) => m.id === incoming.id) ? prev : [...prev, incoming]));
      // Read as it arrives only while you're actually looking at this window
      // (like Google Chat). Otherwise it stays unread until you come back.
      if (incoming.direction === 'inbound' && isWindowFocused()) {
        api(`/api/conversations/${conversationId}/read`, { method: 'POST' }).catch(() => undefined);
      }
    };
    const onUpdated = (data: { conversationId?: string; payload?: Record<string, unknown> }) => {
      if (data.conversationId !== conversationId || !data.payload) return;
      const p = data.payload as {
        messageId: string;
        status?: string;
        body?: string;
        isPinned?: boolean;
        isStarred?: boolean;
        labels?: ChatMessage['labels'];
      };
      setMessages((prev) =>
        prev.map((m) => {
          if (m.id !== p.messageId) return m;
          return {
            ...m,
            ...(p.status !== undefined && { status: p.status }),
            ...(p.body !== undefined && { body: p.body }),
            ...(p.isPinned !== undefined && { isPinned: p.isPinned }),
            ...(p.isStarred !== undefined && { isStarred: p.isStarred }),
            ...(p.labels !== undefined && { labels: p.labels }),
          };
        }),
      );
      if (p.isPinned !== undefined) loadPinned();
    };
    const onRetried = (data: { conversationId?: string; payload?: { messageId: string } }) => {
      if (data.conversationId !== conversationId || !data.payload) return;
      setMessages((prev) => prev.map((m) => (m.id === data.payload!.messageId ? { ...m, errorMessage: 'retried' } : m)));
    };
    const onConv = (data: { conversationId?: string | null }) => {
      if (!data.conversationId || data.conversationId === conversationId) loadDetail();
    };
    socket.on('message.added', onAdded);
    socket.on('message.updated', onUpdated);
    socket.on('message.retried', onRetried);
    socket.on('conversation.updated', onConv);
    return () => {
      socket.off('message.added', onAdded);
      socket.off('message.updated', onUpdated);
      socket.off('message.retried', onRetried);
      socket.off('conversation.updated', onConv);
    };
  }, [socket, conversationId, loadDetail, loadPinned]);

  // Coming back to the window with this chat open counts as reading it.
  const focused = useWindowFocus();
  useEffect(() => {
    if (!conversationId || !focused) return;
    api(`/api/conversations/${conversationId}/read`, { method: 'POST' }).catch(() => undefined);
  }, [conversationId, focused]);

  // Safety net: re-sync the open thread from the API on every (re)connect.
  // Outbox replay should already cover anything missed while the socket was
  // down, but a dropped replay used to leave a message invisible until the page
  // was reloaded. Merging a fresh page makes that unrecoverable state
  // impossible — an inbound message can no longer go missing from the view.
  useEffect(() => {
    if (!socket || !conversationId) return;
    const resync = () => {
      api<{ messages: ChatMessage[] }>(
        `/api/conversations/${conversationId}/messages?limit=${PAGE_SIZE}`,
      )
        .then((r) => {
          setMessages((prev) => {
            const seen = new Set(prev.map((m) => m.id));
            const missing = r.messages.filter((m) => !seen.has(m.id));
            return missing.length ? [...prev, ...missing].sort(bySentAt) : prev;
          });
        })
        .catch(() => undefined);
    };
    socket.on('connect', resync);
    return () => {
      socket.off('connect', resync);
    };
  }, [socket, conversationId]);

  useEffect(() => {
    // Prepending older messages must not yank the view back to the bottom.
    if (skipAutoScroll.current) {
      skipAutoScroll.current = false;
      return;
    }
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // In-chat search (debounced, server-side so it covers the whole history).
  useEffect(() => {
    if (!searchOpen || !conversationId) return;
    const q = searchQ.trim();
    if (!q) {
      setHits(null);
      return;
    }
    const t = window.setTimeout(() => {
      api<{ results: SearchHit[] }>(`/api/conversations/${conversationId}/search?q=${encodeURIComponent(q)}`)
        .then((r) => {
          setHits(r.results);
          setHitIdx(0);
          if (r.results[0]) void jumpToMessage(r.results[0].id);
        })
        .catch(() => setHits([]));
    }, 300);
    return () => window.clearTimeout(t);
  }, [searchQ, searchOpen, conversationId, jumpToMessage]);

  function closeSearch() {
    setSearchOpen(false);
    setSearchQ('');
    setHits(null);
  }

  function stepHit(delta: number) {
    if (!hits?.length) return;
    const next = (hitIdx + delta + hits.length) % hits.length;
    setHitIdx(next);
    void jumpToMessage(hits[next]!.id);
  }

  const loadMore = useCallback(() => {
    if (!conversationId || loadingMore || !hasMore) return;
    const oldest = messages[0];
    if (!oldest) return;
    setLoadingMore(true);
    // Composite cursor: `before` is the oldest loaded message's sentAt, and
    // `beforeId` breaks ties between messages sharing that timestamp — without
    // it the server skips the whole tied group.
    api<{ messages: ChatMessage[] }>(
      `/api/conversations/${conversationId}/messages?limit=${PAGE_SIZE}` +
        `&before=${encodeURIComponent(oldest.sentAt)}` +
        `&beforeId=${encodeURIComponent(oldest.id)}`,
    )
      .then((r) => {
        setHasMore(r.messages.length === PAGE_SIZE);
        if (r.messages.length === 0) return;
        skipAutoScroll.current = true;
        setMessages((prev) => {
          const seen = new Set(prev.map((m) => m.id));
          return [...r.messages.filter((m) => !seen.has(m.id)), ...prev];
        });
      })
      .catch(() => undefined)
      .finally(() => setLoadingMore(false));
  }, [conversationId, loadingMore, hasMore, messages]);

  const handleSent = useCallback((m: ChatMessage) => {
    setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]));
  }, []);

  const setLocal = (id: string, patch: Partial<ChatMessage>) =>
    setMessages((prev) => prev.map((x) => (x.id === id ? { ...x, ...patch } : x)));

  async function sendFlag(id: string, body: { isPinned?: boolean; isStarred?: boolean }) {
    setLocal(id, body);
    await api(`/api/messages/${id}`, { method: 'PATCH', body });
    if (body.isPinned !== undefined) loadPinned();
  }

  async function flagMessage(m: ChatMessage, body: { isPinned?: boolean; isStarred?: boolean }) {
    const reverse: { isPinned?: boolean; isStarred?: boolean } = {};
    if (body.isPinned !== undefined) reverse.isPinned = !body.isPinned;
    if (body.isStarred !== undefined) reverse.isStarred = !body.isStarred;
    try {
      await sendFlag(m.id, body);
      const what =
        body.isStarred !== undefined ? (body.isStarred ? 'Message starred' : 'Message unstarred') : body.isPinned ? 'Message pinned' : 'Message unpinned';
      recordUndo({ label: what, undo: () => sendFlag(m.id, reverse), redo: () => sendFlag(m.id, body) });
    } catch (e) {
      toast((e as Error).message || 'Could not update the message.', 'error');
    }
  }

  async function sendMessageLabels(id: string, labels: NonNullable<ChatMessage['labels']>) {
    setLocal(id, { labels });
    await api(`/api/messages/${id}/labels`, { method: 'PUT', body: { labelIds: labels.map((l) => l.id) } });
  }

  async function removeMessageLabel(m: ChatMessage, labelId: string) {
    const before = m.labels ?? [];
    const rest = before.filter((l) => l.id !== labelId);
    const name = before.find((l) => l.id === labelId)?.name ?? 'label';
    try {
      await sendMessageLabels(m.id, rest);
      recordUndo(
        { label: `remove label “${name}”`, undo: () => sendMessageLabels(m.id, before), redo: () => sendMessageLabels(m.id, rest) },
        `Label “${name}” removed`,
      );
    } catch (e) {
      setLocal(m.id, { labels: m.labels });
      toast((e as Error).message || 'Could not remove the label.', 'error');
    }
  }

  async function retry(m: ChatMessage) {
    try {
      const r = await api<{ message: ChatMessage }>(`/api/messages/${m.id}/retry`, { method: 'POST' });
      setMessages((prev) => [...prev.map((x) => (x.id === m.id ? { ...x, errorMessage: 'retried' } : x)), r.message]);
      toast('Sent again', 'ok');
    } catch (e) {
      if (e instanceof ApiError && e.code === 'WINDOW_CLOSED') setWindowOpen(false);
      toast((e as Error).message || 'Retry failed.', 'error');
    }
  }

  async function toggleAi(enabled: boolean) {
    if (!conversationId) return;
    try {
      const r = await api<{ masterTurnedOn: boolean; blocked: string | null }>(`/api/ai/chats/${conversationId}/toggle`, {
        method: 'POST',
        body: { enabled },
      });
      loadDetail();
      if (r.masterTurnedOn) toast('AI switched on (for the app and this chat)', 'ok');
      else if (enabled && r.blocked) toast(`AI is on, but not answering yet: ${r.blocked}`, 'warn', { label: 'Settings', onClick: () => setDrawer('ai') });
      else toast(enabled ? 'AI on in this chat' : 'AI off in this chat', 'ok');
    } catch (e) {
      toast((e as Error).message || 'Could not switch the AI.', 'error');
    }
  }

  /** Put a personal upload link in the message box, ready to send. */
  async function insertUploadLink() {
    if (!conversationId) return;
    try {
      const r = await api<{ url: string; maxMb: number; days: number }>('/api/upload-links', {
        method: 'POST',
        body: { conversationId },
      });
      setInject({
        text: `הקובץ גדול מדי לוואטסאפ? אפשר לשלוח אותו כאן (עד ${r.maxMb}MB):\n${r.url}`,
        nonce: Date.now(),
      });
    } catch (e) {
      toast((e as Error).message || 'Could not create the link.', 'error');
    }
  }

  async function patchConv(body: Record<string, unknown>, msg?: string) {
    if (!conversationId) return;
    try {
      await api(`/api/conversations/${conversationId}`, { method: 'PATCH', body });
      loadDetail();
      if (msg) toast(msg, 'ok');
      if (body.isArchived) onLeave?.();
    } catch (e) {
      toast((e as Error).message || 'Could not update the chat.', 'error');
    }
  }

  async function sendSuggestion(text: string) {
    if (!conversationId) return;
    try {
      const { message } = await api<{ message: ChatMessage }>('/api/messages', {
        method: 'POST',
        body: { conversationId, body: text, clientId: 'c_' + Math.random().toString(36).slice(2) },
      });
      handleSent(message);
    } catch (e) {
      toast((e as Error).message || 'Could not send.', 'error');
    }
  }

  // Reaction rows are hidden from the thread and attached to their target bubble.
  const { bubbles, reactionsByTarget } = useMemo(() => foldReactions(messages), [messages]);

  if (!conversationId) {
    return (
      <div className="flex h-full flex-col items-center justify-center text-center text-ink-muted">
        <div className="max-w-md p-8">
          <h2 className="mb-2 text-lg font-medium text-ink">Select a conversation</h2>
          <p className="text-sm">
            Pick a chat from the list on the left to see messages. New incoming messages appear
            here in real time.
          </p>
        </div>
      </div>
    );
  }

  const title = detail
    ? detail.contact.displayName ?? detail.contact.profileName ?? detail.contact.phoneNumber
    : '…';
  const left = detail ? remaining(detail.window.closesAt) : null;

  return (
    <div className="flex h-full">
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Header */}
        <header data-note-anchor="chat-header" className="flex min-h-[56px] items-center justify-between gap-3 border-b border-black/10 bg-[#f0f2f5] px-4 py-2">
          <button type="button" className="flex min-w-0 items-center gap-3 text-left" onClick={() => setShowInfo(true)} title="Contact info">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 truncate font-medium text-ink">
                {title}

              </div>
              {detail && (
                <div className="truncate text-xs text-ink-muted" dir="ltr">
                  {detail.contact.phoneNumber}
                  {features.labels && detail.labels.length > 0 && <span dir="auto"> · {detail.labels.map((l) => l.name).join(', ')}</span>}
                </div>
              )}
            </div>
          </button>
          <div className="flex shrink-0 items-center gap-1">
            {detail && (
              <span
                className={
                  'mr-1 rounded-full px-2.5 py-1 text-xs font-medium ' +
                  (detail.window.open ? 'bg-green-100 text-green-800' : 'bg-gray-200 text-gray-600')
                }
                title={detail.window.closesAt ? `Closes ${new Date(detail.window.closesAt).toLocaleString('he-IL')}` : undefined}
              >
                {detail.window.open
                  ? features.windowTimer && left
                    ? `Window open · ${left} left`
                    : '24h window open'
                  : 'Template required'}
              </span>
            )}
            {features.aiAgent && detail && (
              <div
                className={
                  'mr-1 flex items-center gap-2 rounded-full border py-1 pl-2.5 pr-1.5 transition ' +
                  (detail.ai?.enabled ? 'border-brand-action/40 bg-brand-action/10' : 'border-black/10 bg-white')
                }
              >
                <button
                  type="button"
                  onClick={() => setDrawer((d) => (d === 'ai' ? null : 'ai'))}
                  className="flex items-center gap-1.5 text-xs font-medium text-ink hover:text-brand-primary"
                  title="AI agent settings for this chat"
                >
                  <Headset size={16} strokeWidth={1.8} className={detail.ai?.enabled ? 'text-brand-primary' : 'text-ink-muted'} />
                  AI
                </button>
                <Toggle checked={Boolean(detail.ai?.enabled)} onChange={(v) => void toggleAi(v)} />
              </div>
            )}
            {features.pinMessages && pinned.length > 0 && (
              <PinnedMenu
                pinned={pinned}
                open={pinsOpen}
                setOpen={setPinsOpen}
                onGo={(id) => {
                  setPinsOpen(false);
                  void jumpToMessage(id);
                }}
                onUnpin={(id) => void flagMessage({ id } as ChatMessage, { isPinned: false })}
              />
            )}
            {features.searchInChat &&
              (searchOpen ? (
                // The search field opens right where the icon is, in the header —
                // no extra row under it.
                <div className="mr-1 flex h-8 w-72 items-center gap-1 rounded-full border border-black/10 bg-white pl-3 pr-1 shadow-sm focus-within:border-brand-primary">
                  <Search size={15} className="shrink-0 text-ink-muted" />
                  <input
                    autoFocus
                    value={searchQ}
                    onChange={(e) => setSearchQ(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') stepHit(e.shiftKey ? -1 : 1);
                      if (e.key === 'Escape') closeSearch();
                    }}
                    placeholder="Search this chat…"
                    className="min-w-0 flex-1 bg-transparent text-sm focus:outline-none"
                  />
                  {hits && (
                    <span className="shrink-0 text-[11px] tabular-nums text-ink-muted">
                      {hits.length ? `${hitIdx + 1}/${hits.length}${hits.length === 100 ? '+' : ''}` : 'None'}
                    </span>
                  )}
                  <SearchStep title="Newer match (Shift+Enter)" disabled={!hits?.length} onClick={() => stepHit(-1)}>
                    <ChevronUp size={16} strokeWidth={2} />
                  </SearchStep>
                  <SearchStep title="Older match (Enter)" disabled={!hits?.length} onClick={() => stepHit(1)}>
                    <ChevronDown size={16} strokeWidth={2} />
                  </SearchStep>
                  <SearchStep title="Close search (Esc)" onClick={closeSearch}>
                    <X size={15} strokeWidth={2} />
                  </SearchStep>
                </div>
              ) : (
                <IconButton title="Search in chat" onClick={() => setSearchOpen(true)}>
                  <Search size={18} strokeWidth={1.8} />
                </IconButton>
              ))}
            <Dropdown
              trigger={
                <IconButton title="Menu">
                  <MoreVertical size={18} strokeWidth={1.8} />
                </IconButton>
              }
              items={[
                { label: 'Contact info', icon: <Info size={16} />, onClick: () => setShowInfo(true) },
                { label: 'Send upload link (big files)', icon: <FileUp size={16} />, onClick: () => void insertUploadLink() },
                { label: 'AI agent', icon: <Headset size={16} />, hidden: !features.aiAgent, onClick: () => setDrawer('ai') },
                { label: 'Notification sound', icon: <BellRing size={16} />, onClick: () => setShowRing(true) },
                {
                  label: detail?.isPinned ? 'Unpin chat' : 'Pin chat',
                  icon: detail?.isPinned ? <PinOff size={16} /> : <Pin size={16} />,
                  hidden: !features.pinChats || !detail || detail.isArchived,
                  onClick: () => void patchConv({ isPinned: !detail?.isPinned }),
                },
                {
                  label: detail?.isArchived ? 'Unarchive chat' : 'Archive chat',
                  icon: detail?.isArchived ? <ArchiveRestore size={16} /> : <Archive size={16} />,
                  hidden: !features.archive || !detail,
                  onClick: () => void patchConv({ isArchived: !detail?.isArchived }, detail?.isArchived ? 'Chat unarchived' : 'Chat archived'),
                },
                {
                  label: 'Mark as unread',
                  icon: <MailOpen size={16} />,
                  hidden: !features.markUnread,
                  onClick: () => void patchConv({ markedUnread: true }, 'Marked as unread').then(() => onLeave?.()),
                },
                { label: 'Labels…', icon: <Tag size={16} />, hidden: !features.labels, onClick: () => setShowLabels(true) },
                {
                  label: 'Export chat (.txt)',
                  icon: <Download size={16} />,
                  hidden: !features.exportChat,
                  onClick: () => window.open(`/api/conversations/${conversationId}/export`, '_blank'),
                },
                {
                  label: 'Export chat (PDF / print)',
                  icon: <Printer size={16} />,
                  hidden: !features.exportChat,
                  onClick: () => window.open(`/api/conversations/${conversationId}/export?format=html`, '_blank'),
                },
              ]}
            />
          </div>
        </header>

        {/* Messages */}
        <div data-note-anchor="messages" className="chat-canvas scroll-thin flex-1 overflow-y-auto px-6 py-4">
          {loading && <div className="text-center text-sm text-ink-muted">Loading…</div>}
          {!loading && bubbles.length === 0 && (
            <div className="text-center text-sm text-ink-muted">No messages yet.</div>
          )}
          <div className="mx-auto flex max-w-3xl flex-col gap-1.5">
            {hasMore && (
              <div className="py-2 text-center">
                <button
                  onClick={loadMore}
                  disabled={loadingMore}
                  className="rounded px-4 py-1.5 text-xs text-ink-muted hover:bg-surface-hover disabled:opacity-50"
                >
                  {loadingMore ? 'טוען…' : 'טען הודעות קודמות'}
                </button>
              </div>
            )}
            {bubbles.map((m, i) => {
              // A separator opens every new calendar day, so a bubble showing only
              // "14:30" always sits under a heading saying which day that was.
              const prev = bubbles[i - 1];
              const newDay = !prev || dayKey(prev.sentAt) !== dayKey(m.sentAt);
              return (
                <Fragment key={m.id}>
                  {newDay && <DateDivider iso={m.sentAt} />}
                  <Bubble
                    message={m}
                    reactions={reactionsByTarget.get(m.id)}
                    onOpenImage={setLightbox}
                    onReply={setReplyingTo}
                    onQuoteClick={(id) => void jumpToMessage(id)}
                    highlighted={highlightedId === m.id}
                    searchTerm={searchOpen ? searchQ.trim() : ''}
                    onFlag={(b) => void flagMessage(m, b)}
                    onForward={() => setForwarding(m)}
                    onLabels={() => setLabelsFor(m)}
                    onRemoveLabel={(id) => void removeMessageLabel(m, id)}
                    onRetry={() => void retry(m)}
                    onCopy={() => void copyText(m.body ?? '').then((ok) => toast(ok ? 'Copied' : 'Could not copy', ok ? 'ok' : 'error'))}
                    onOpenChat={onOpenChat}
                  />
                </Fragment>
              );
            })}
            <div ref={bottomRef} />
          </div>
        </div>

        {/* AI draft waiting for the operator */}
        {features.aiAgent && detail?.aiSuggestion && (
          <div className="border-t border-black/10 bg-amber-50 px-4 py-2">
            <div className="mx-auto flex max-w-3xl items-start gap-3">
              <Sparkles size={16} className="mt-0.5 shrink-0 text-amber-600" />
              <div className="min-w-0 flex-1">
                <div className="text-xs font-medium text-amber-800">AI draft</div>
                <div className="line-clamp-3 whitespace-pre-wrap text-sm text-ink">{detail.aiSuggestion}</div>
              </div>
              <div className="flex shrink-0 flex-col gap-1">
                {windowOpen && (
                  <button
                    type="button"
                    className="rounded-full bg-brand-primary px-3 py-1 text-xs font-medium text-white hover:opacity-90"
                    onClick={() => void sendSuggestion(detail.aiSuggestion!)}
                  >
                    Send
                  </button>
                )}
                <button
                  type="button"
                  className="rounded-full px-3 py-1 text-xs text-brand-link hover:bg-black/5"
                  onClick={() => {
                    setInject({ text: detail.aiSuggestion!, nonce: Date.now() });
                    void patchConv({ clearAiSuggestion: true });
                  }}
                >
                  Edit
                </button>
                <button type="button" className="rounded-full px-3 py-1 text-xs text-ink-muted hover:text-red-600" onClick={() => void patchConv({ clearAiSuggestion: true })}>
                  Dismiss
                </button>
              </div>
            </div>
          </div>
        )}

        <ScheduledBar conversationId={conversationId} />

        <InputBar
          conversationId={conversationId}
          windowOpen={windowOpen}
          onSent={handleSent}
          setWindowOpen={setWindowOpen}
          replyingTo={replyingTo}
          onCancelReply={() => setReplyingTo(null)}
          inject={inject}
        />
      </div>

      {showInfo && detail && <ContactPanel detail={detail} onClose={() => setShowInfo(false)} onChanged={loadDetail} onOpenAi={() => setDrawer('ai')} />}
      {drawer === 'ai' && detail && (
        <AiChatPanel
          conversationId={detail.id}
          chatName={title}
          paused={detail.aiPausedUntil}
          enabledHint={Boolean(detail.ai?.enabled)}
          onClose={() => setDrawer(null)}
          onChanged={loadDetail}
          onOpenSettings={onOpenSettings}
        />
      )}
      {showRing && detail && (
        <Modal title="Notification sound" subtitle={title} onClose={() => setShowRing(false)}>
          <RingtonePicker
            value={detail.ringtone ?? null}
            allowDefault
            onChange={(v) => void patchConv({ ringtone: v }, 'Sound saved')}
          />
        </Modal>
      )}
      {showLabels && detail && (
        <LabelPicker conversationId={detail.id} selected={detail.labels.map((l) => l.id)} onClose={() => setShowLabels(false)} onSaved={loadDetail} />
      )}
      {labelsFor && (
        <LabelPicker
          messageId={labelsFor.id}
          selected={(labelsFor.labels ?? []).map((l) => l.id)}
          onClose={() => setLabelsFor(null)}
          onSavedLabels={(labels) => setMessages((prev) => prev.map((x) => (x.id === labelsFor.id ? { ...x, labels } : x)))}
        />
      )}
      {forwarding && <ForwardModal message={forwarding} onClose={() => setForwarding(null)} />}

      {/* Image lightbox */}
      {lightbox && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-6"
          onClick={() => setLightbox(null)}
        >
          <img
            src={lightbox}
            alt="full size"
            className="max-h-[90vh] max-w-[90vw] rounded object-contain"
            onClick={(e) => e.stopPropagation()}
          />
          <button
            onClick={() => setLightbox(null)}
            className="absolute right-5 top-4 text-3xl leading-none text-white/90 hover:text-white"
            title="Close"
          >
            ×
          </button>
          <a
            href={`${lightbox}?download=1`}
            onClick={(e) => e.stopPropagation()}
            className="absolute bottom-5 rounded-full bg-white/90 px-4 py-2 text-sm font-medium text-ink hover:bg-white"
            target="_blank"
            rel="noreferrer"
          >
            Download
          </a>
        </div>
      )}
    </div>
  );
}

/**
 * Pinned messages: a pin button in the chat header with the count on it. It
 * takes no room in the chat; clicking opens a floating panel over the chat
 * with every pinned message — click one to jump to it, or unpin it there.
 */
function PinnedMenu({
  pinned,
  open,
  setOpen,
  onGo,
  onUnpin,
}: {
  pinned: PinnedItem[];
  open: boolean;
  setOpen: (v: boolean | ((o: boolean) => boolean)) => void;
  onGo: (id: string) => void;
  onUnpin: (id: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, setOpen]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        title={`Pinned messages (${pinned.length})`}
        aria-label="Pinned messages"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={
          'relative flex h-8 w-8 items-center justify-center rounded-full transition ' +
          (open ? 'bg-black/10 text-brand-primary' : 'text-ink-muted hover:bg-black/5 hover:text-ink')
        }
      >
        <Pin size={17} strokeWidth={1.8} />
        <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-brand-link px-1 text-[9px] font-semibold leading-none text-white">
          {pinned.length}
        </span>
      </button>
      {open && (
        <div className="absolute right-0 top-full z-40 mt-2 w-80 overflow-hidden rounded-xl border border-gray-200 bg-white shadow-xl">
          <div className="flex items-center gap-2 border-b border-black/[0.06] px-4 py-2.5">
            <Pin size={14} className="text-ink-muted" />
            <span className="flex-1 text-sm font-medium text-ink">Pinned messages</span>
            <span className="text-xs tabular-nums text-ink-muted">{pinned.length}</span>
          </div>
          <ul className="scroll-thin max-h-80 overflow-y-auto py-1">
            {pinned.map((p) => (
              <li key={p.id} className="group flex items-start gap-1 px-2">
                <button
                  type="button"
                  onClick={() => onGo(p.id)}
                  className="min-w-0 flex-1 rounded-lg px-2 py-2 text-left hover:bg-black/[0.04]"
                  title="Go to this message"
                >
                  <div dir="auto" className="line-clamp-2 break-words text-sm text-ink">
                    {p.body?.replace(/\s+/g, ' ') || (p.mediaName ? `📎 ${p.mediaName}` : `[${p.type}]`)}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => onUnpin(p.id)}
                  title="Unpin"
                  aria-label="Unpin"
                  className="mt-1.5 shrink-0 rounded-full p-1.5 text-ink-muted opacity-0 transition hover:bg-black/5 hover:text-red-600 focus:opacity-100 group-hover:opacity-100"
                >
                  <X size={13} strokeWidth={2.2} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Small round button inside the header search field (newer / older / close). */
function SearchStep({ title, onClick, disabled, children }: { title: string; onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      onClick={onClick}
      disabled={disabled}
      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-ink-muted transition hover:bg-black/5 hover:text-ink disabled:pointer-events-none disabled:opacity-35"
    >
      {children}
    </button>
  );
}

/** Wrap matches of `term` in <mark> (plain-text fallback used while searching). */
function Highlight({ text, term }: { text: string; term: string }) {
  const i = text.toLowerCase().indexOf(term.toLowerCase());
  if (i < 0) return <RichText text={text} />;
  const parts: Array<{ t: string; hit: boolean }> = [];
  let rest = text;
  const lower = term.toLowerCase();
  while (rest) {
    const j = rest.toLowerCase().indexOf(lower);
    if (j < 0) {
      parts.push({ t: rest, hit: false });
      break;
    }
    if (j > 0) parts.push({ t: rest.slice(0, j), hit: false });
    parts.push({ t: rest.slice(j, j + term.length), hit: true });
    rest = rest.slice(j + term.length);
  }
  return (
    <>
      {parts.map((p, k) =>
        p.hit ? (
          <mark key={k} className="rounded bg-yellow-200 px-0.5 text-ink">
            {p.t}
          </mark>
        ) : (
          <span key={k}>{p.t}</span>
        ),
      )}
    </>
  );
}

function Bubble({
  message,
  reactions,
  onOpenImage,
  onReply,
  onQuoteClick,
  highlighted,
  searchTerm,
  onFlag,
  onForward,
  onLabels,
  onRemoveLabel,
  onRetry,
  onCopy,
  onOpenChat,
}: {
  message: ChatMessage;
  onOpenChat?: (id: string) => void;
  reactions?: MessageReaction[];
  onOpenImage: (url: string) => void;
  onReply: (m: ChatMessage) => void;
  onQuoteClick: (id: string) => void;
  highlighted: boolean;
  searchTerm: string;
  onFlag: (b: { isPinned?: boolean; isStarred?: boolean }) => void;
  onForward: () => void;
  onLabels: () => void;
  onRemoveLabel: (labelId: string) => void;
  onRetry: () => void;
  onCopy: () => void;
}) {
  const { features } = useAppData();
  const outbound = message.direction === 'outbound';
  const time = new Date(message.sentAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  const canRetry = features.retryFailed && outbound && message.status === 'failed' && message.errorMessage !== 'retried';
  const canForward = features.forward && (Boolean(message.body?.trim()) || message.hasMedia);

  const menu = (
    <Dropdown
      align={outbound ? 'right' : 'left'}
      className="absolute right-1 top-1 z-10 opacity-0 transition group-hover:opacity-100 data-[open=true]:opacity-100"
      trigger={
        <span
          className={
            'flex h-5 w-5 items-center justify-center rounded-full text-ink-muted shadow-sm hover:text-ink ' +
            (outbound ? 'bg-chat-out' : 'bg-chat-in')
          }
          title="Message options"
        >
          <ChevronDown size={16} />
        </span>
      }
      items={[
        { label: 'Reply', icon: <CornerUpLeft size={16} />, onClick: () => onReply(message) },
        { label: 'Copy', icon: <Copy size={16} />, hidden: !features.copyMessage || !message.body, onClick: onCopy },
        {
          label: message.isStarred ? 'Unstar' : 'Star',
          icon: message.isStarred ? <StarOff size={16} /> : <Star size={16} />,
          hidden: !features.starMessages,
          onClick: () => onFlag({ isStarred: !message.isStarred }),
        },
        {
          label: message.isPinned ? 'Unpin' : 'Pin',
          icon: message.isPinned ? <PinOff size={16} /> : <Pin size={16} />,
          hidden: !features.pinMessages,
          onClick: () => onFlag({ isPinned: !message.isPinned }),
        },
        { label: 'Forward', icon: <Forward size={16} />, hidden: !canForward, onClick: onForward },
        { label: 'Labels…', icon: <Tag size={16} />, hidden: !features.labels, onClick: onLabels },
        { label: 'Retry sending', icon: <RotateCw size={16} />, hidden: !canRetry, onClick: onRetry },
      ]}
    />
  );

  return (
    <div
      id={`msg-${message.id}`}
      className={
        'group flex ' +
        (outbound ? 'justify-end' : 'justify-start') +
        // Room for the reaction chip, which overlaps the bubble's bottom edge.
        (reactions?.length ? ' mb-3' : '')
      }
    >
      {/* Reply action (left of outbound bubbles) */}
      {outbound && <ReplyButton onClick={() => onReply(message)} />}
      <div
        className={
          'relative max-w-[75%] rounded-lg px-2.5 py-1.5 text-sm shadow-sm transition ' +
          (outbound ? 'rounded-tr-none bg-chat-out' : 'rounded-tl-none bg-chat-in') +
          ' text-ink' +
          (highlighted ? ' ring-2 ring-brand-action' : '')
        }
      >
        {menu}
        {message.origin && ORIGIN_BADGE[message.origin] && (
          <div className="mb-0.5 flex items-center gap-1 pr-5 text-[10px] font-medium text-ink-muted">
            {(() => {
              const b = ORIGIN_BADGE[message.origin!]!;
              return (
                <>
                  <b.Icon size={11} /> {b.label}
                </>
              );
            })()}
          </div>
        )}
        {message.replyTo && (
          <button
            type="button"
            onClick={() => message.replyTo && onQuoteClick(message.replyTo.id)}
            className="mb-1 block w-full rounded border-l-4 border-brand-link bg-brand-action/10 px-2 py-1 text-left text-xs hover:bg-brand-action/20"
            title="Go to the quoted message"
          >
            <div className="font-medium text-brand-primary">
              {message.replyTo.direction === 'outbound' ? 'You' : 'Them'}
            </div>
            <div className="truncate text-ink-muted">
              {message.replyTo.body ?? `[${message.replyTo.type}]`}
            </div>
          </button>
        )}
        {features.labels && message.labels && message.labels.length > 0 && (
          <div className="mb-1 flex flex-wrap gap-1 pr-5">
            {message.labels.map((l) => (
              <LabelChip key={l.id} name={l.name} color={l.color} onRemove={() => onRemoveLabel(l.id)} />
            ))}
          </div>
        )}
        {isContactCard(message) ? (
          <ContactCards body={message.body ?? ''} onOpenChat={onOpenChat} />
        ) : (
          message.hasMedia && message.mediaUrl && <MediaContent message={message} onOpenImage={onOpenImage} />
        )}
        {message.body && !isContactCard(message) && <div dir="auto" className="whitespace-pre-wrap break-words pr-4">
            {searchTerm ? <Highlight text={message.body} term={searchTerm} /> : <RichText text={message.body} />}
          </div>}
        <div className="mt-0.5 flex items-center justify-end gap-1 text-[10px] text-ink-muted">
          {message.isPinned && features.pinMessages && (
            <RemovableIcon icon={<Pin size={11} />} title="Unpin" onRemove={() => onFlag({ isPinned: false })} />
          )}
          {message.isStarred && features.starMessages && (
            <RemovableIcon icon={<Star size={11} className="fill-current" />} title="Unstar" onRemove={() => onFlag({ isStarred: false })} />
          )}
          {/* Hover shows the full date — the bubble itself only has room for the
              time, and the day separator above may have scrolled out of view. */}
          <span title={new Date(message.sentAt).toLocaleString('he-IL')}>{time}</span>
          {outbound && <StatusTick status={message.status} />}
        </div>
        {canRetry && (
          <button type="button" onClick={onRetry} className="mt-1 text-[11px] font-medium text-red-600 hover:underline">
            <span className="inline-flex items-center gap-1"><RotateCw size={11} /> Retry</span>
          </button>
        )}
        {message.buttons && message.buttons.length > 0 && <QuickReplyChips labels={message.buttons} />}
        {/* Reaction chip, WhatsApp-style: overlapping the bubble's bottom corner. */}
        {reactions && reactions.length > 0 && (
          <div
            className={
              'absolute -bottom-2.5 flex items-center gap-0.5 rounded-full border border-black/5 ' +
              'bg-white px-1.5 py-0.5 text-xs shadow-sm ' +
              (outbound ? 'left-1.5' : 'right-1.5')
            }
            title={reactions.map((r) => (r.direction === 'outbound' ? `You: ${r.emoji}` : r.emoji)).join('  ')}
          >
            {reactions.map((r) => (
              <span key={r.id} className="leading-none">
                {r.emoji}
              </span>
            ))}
          </div>
        )}
      </div>
      {/* Reply action (right of inbound bubbles) */}
      {!outbound && <ReplyButton onClick={() => onReply(message)} />}
    </div>
  );
}


/**
 * Quick-reply chips under a bubble.
 *
 * A read-only echo of what the customer's WhatsApp renders — they tap on their
 * phone, not here, and the tap comes back as an ordinary inbound message whose
 * body is the button's label. Rendered as disabled buttons rather than plain
 * text so it stays obvious this is the message's shape, not a control for us.
 */
function QuickReplyChips({ labels }: { labels: string[] }) {
  return (
    <div className="-mx-2.5 -mb-1.5 mt-1.5 border-t border-black/10">
      {labels.map((label, i) => (
        <div
          key={`${label}-${i}`}
          className={
            'px-2.5 py-1.5 text-center text-sm font-medium text-brand-link ' +
            (i > 0 ? 'border-t border-black/10' : '')
          }
          title="Your customer taps this in WhatsApp; the reply arrives as a normal message"
        >
          {label}
        </div>
      ))}
    </div>
  );
}

/** Centred day heading between message groups, WhatsApp-style. */
function DateDivider({ iso }: { iso: string }) {
  return (
    <div className="my-2 flex justify-center">
      <span
        className="rounded-full bg-white/90 px-3 py-1 text-[11px] font-medium text-ink-muted shadow-sm"
        // Hovering gives the exact date even when the label reads "היום".
        title={new Date(iso).toLocaleDateString('he-IL', {
          weekday: 'long',
          day: 'numeric',
          month: 'long',
          year: 'numeric',
        })}
      >
        {dayLabel(iso)}
      </span>
    </div>
  );
}

function ReplyButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title="Reply"
      className="mx-1 self-center text-ink-muted opacity-0 transition group-hover:opacity-100 hover:text-brand-primary"
    >
      <svg viewBox="0 0 24 24" className="h-4 w-4 fill-current">
        <path d="M10 9V5l-7 7 7 7v-4.1c5 0 8.5 1.6 11 5.1-1-5-4-10-11-11z" />
      </svg>
    </button>
  );
}

/** A shared WhatsApp contact (a vCard file the server already read into the text). */
function isContactCard(m: ChatMessage): boolean {
  return /^text\/(x-)?vcard/i.test(m.mediaMime ?? '') && (m.body ?? '').startsWith('👤');
}

function ContactCards({ body, onOpenChat }: { body: string; onOpenChat?: (id: string) => void }) {
  const { toast } = useAppData();
  const cards = body
    .split(/\n\s*\n/)
    .map((block) => {
      const [first = '', ...phones] = block.split('\n').map((l) => l.trim()).filter(Boolean);
      return { name: first.replace(/^👤\s*/, '') || 'Contact', phones };
    })
    .filter((c) => c.name || c.phones.length);

  async function openChat(phone: string, name: string) {
    try {
      const r = await api<{ conversation: { id: string } }>('/api/conversations', {
        method: 'POST',
        body: { phoneNumber: phone.replace(/[^\d+]/g, ''), displayName: name },
      });
      onOpenChat?.(r.conversation.id);
    } catch (e) {
      toast((e as Error).message || 'Could not open the chat.', 'error');
    }
  }

  return (
    <div className="mb-1 flex min-w-[14rem] flex-col gap-1.5">
      {cards.map((c, i) => (
        <div key={i} className="rounded-lg bg-black/[0.04] px-3 py-2">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#dfe5e7] text-[#8696a0]">
              <UserRound size={20} />
            </span>
            <span dir="auto" className="min-w-0 flex-1 truncate font-medium text-ink">{c.name}</span>
          </div>
          {c.phones.map((p) => (
            <div key={p} className="mt-1.5 flex items-center gap-2 border-t border-black/[0.06] pt-1.5 text-xs">
              <span dir="ltr" className="flex-1 text-ink-muted">{p}</span>
              <button
                type="button"
                onClick={() => void copyText(p).then((ok) => toast(ok ? 'Number copied' : 'Could not copy', ok ? 'ok' : 'error'))}
                className="font-medium text-brand-link hover:underline"
              >
                Copy
              </button>
              <button type="button" onClick={() => void openChat(p, c.name)} className="font-medium text-brand-link hover:underline">
                Message
              </button>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function MediaContent({
  message,
  onOpenImage,
}: {
  message: ChatMessage;
  onOpenImage: (url: string) => void;
}) {
  const [failed, setFailed] = useState(false);
  const url = message.mediaUrl!;
  const mime = message.mediaMime ?? '';
  const t = message.type;

  // Branch on the message TYPE first (always present, even for realtime arrivals),
  // falling back to the MIME string. This is why a newly-arrived image used to
  // render as a download link — its MIME hadn't arrived yet over the socket.
  const isImage = t === 'image' || mime.startsWith('image/');
  const isVideo = t === 'video' || mime.startsWith('video/');
  const isAudio = t === 'audio' || t === 'voice' || mime.startsWith('audio/');

  if (failed) {
    return (
      <div className="mb-1 rounded bg-black/5 p-3 text-xs text-ink-muted">
        <div>This media couldn’t be shown here.</div>
        <EmailMediaButton messageId={message.id} label="Email it to me" />
      </div>
    );
  }

  // WhatsApp stickers are WebP: shown small and without a frame, like on the phone.
  if (isImage && mime === 'image/webp') {
    return (
      <div className="mb-1">
        <img src={url} alt="sticker" onError={() => setFailed(true)} className="h-36 w-36 object-contain" />
      </div>
    );
  }
  if (isImage) {
    // Click the image to VIEW it full-size in an in-app lightbox (not a new tab).
    return (
      <div className="mb-1">
        <img
          src={url}
          alt="image"
          onError={() => setFailed(true)}
          onClick={() => onOpenImage(url)}
          className="max-h-72 cursor-pointer rounded object-cover"
          title="Click to view full size"
        />
        <div className="mt-1 flex flex-wrap items-center gap-x-3 text-[11px]">
          <EmailMediaButton messageId={message.id} label="✉ Email to me" />
          <CopyMediaLinkButton messageId={message.id} />
        </div>
      </div>
    );
  }
  if (isVideo) {
    return (
      <div className="mb-1">
        <video controls src={url} onError={() => setFailed(true)} className="max-h-72 rounded" />
        <div className="mt-1 flex flex-wrap items-center gap-x-3 text-[11px]">
          <EmailMediaButton messageId={message.id} label="✉ Email to me" />
          <CopyMediaLinkButton messageId={message.id} />
        </div>
      </div>
    );
  }
  if (isAudio) {
    return (
      <div className="mb-1 w-72">
        <AudioPlayer src={url} messageId={message.id} onError={() => setFailed(true)} />
      </div>
    );
  }
  // document / other
  return (
    <div className="mb-1 flex items-center gap-2 rounded bg-black/5 px-3 py-2">
      <span>📎</span>
      <span className="text-ink-muted">{message.mediaName ?? 'File'}</span>
      <EmailMediaButton messageId={message.id} label="✉ Email to me" />
    </div>
  );
}

function StatusTick({ status }: { status: string }) {
  if (status === 'failed') return <span className="text-red-500">failed</span>;
  if (status === 'read') return <span className="text-check-read">✓✓</span>;
  if (status === 'delivered') return <span>✓✓</span>;
  if (status === 'sent') return <span>✓</span>;
  return <span>·</span>;
}

export type { ChatMessage as ConversationMessage };
