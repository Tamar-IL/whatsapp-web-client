import { type PointerEvent as ReactPointerEvent, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { Bell, BellOff, FileText, LogOut, Megaphone, MessageCircle, MessageCircleQuestion, Settings as SettingsIcon, Star, X } from 'lucide-react';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { ChatList } from './ChatList';
import { ConversationView } from './ConversationView';
import { RealtimeProvider, useRealtime } from './RealtimeProvider';
import { AppDataProvider, Toasts, useAppData } from './AppData';
import { SettingsContent, SettingsNav, type SettingsSection } from './SettingsModal';
import { TemplateManager } from './TemplateManager';
import { BulkSendModal } from './BulkSendModal';
import { StarredList } from './StarredModal';
import { AskAiPanel } from './AskAiPanel';
import { ErrorBoundary, PageHost } from './ui';
import { isWindowFocused } from '../lib/useWindowFocus';
import { isNotificationMuted, playMessageDing, setNotificationMuted } from '../lib/sound';

export function AppShell() {
  return (
    <RealtimeProvider>
      <AppDataProvider>
        <Layout />
        <Toasts />
      </AppDataProvider>
    </RealtimeProvider>
  );
}

/** What the left column shows: the chat list, or a side bar instead of a popup. */
type Side = 'chats' | 'settings' | 'starred';
/** What the main area shows besides the open chat. */
type MainPage = 'chat' | 'settings' | 'templates' | 'bulk';

const HI = { size: 18, strokeWidth: 1.8 } as const;

function Layout() {
  const { user, logout } = useAuth();
  const { status, socket } = useRealtime();
  const { features, toast, ringtoneFor } = useAppData();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [jumpTo, setJumpTo] = useState<string | null>(null);
  const [muted, setMuted] = useState<boolean>(isNotificationMuted());
  const [side, setSide] = useState<Side>('chats');
  const [main, setMain] = useState<MainPage>('chat');
  const [section, setSection] = useState<SettingsSection | null>(null);
  const [askOpen, setAskOpen] = useState(false);
  const selectedRef = useRef<string | null>(null);
  selectedRef.current = main === 'chat' ? selectedId : null;
  const { width: leftWidth, startDrag, resetWidth, dragging } = useResizableWidth();

  useEffect(() => {
    if (!socket) return;
    // Ring on a new inbound message with that chat's own sound — but not for the
    // chat you're looking at right now.
    const onAdded = (data: { conversationId?: string; payload?: { direction?: string } }) => {
      if (data?.payload?.direction !== 'inbound') return;
      if (data.conversationId && data.conversationId === selectedRef.current && isWindowFocused()) return;
      playMessageDing(ringtoneFor(data.conversationId));
    };
    // The AI agent asks for a human, or fails — tell the operator wherever they are.
    const onHandoff = (data: { conversationId?: string; payload?: { reason?: string } }) => {
      const id = data.conversationId;
      toast(`A chat needs you${data.payload?.reason ? `: ${data.payload.reason}` : ''}`, 'warn', id ? { label: 'Open', onClick: () => openChat(id) } : undefined);
    };
    const onAiError = (data: { conversationId?: string; payload?: { message?: string } }) => {
      const id = data.conversationId;
      toast(`AI agent: ${data.payload?.message ?? 'error'}`, 'error', id ? { label: 'Open', onClick: () => openChat(id) } : undefined);
    };
    socket.on('message.added', onAdded);
    socket.on('ai.handoff', onHandoff);
    socket.on('ai.error', onAiError);
    return () => {
      socket.off('message.added', onAdded);
      socket.off('ai.handoff', onHandoff);
      socket.off('ai.error', onAiError);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [socket, toast, ringtoneFor]);

  function toggleMute() {
    const next = !muted;
    setMuted(next);
    setNotificationMuted(next);
  }

  function openChat(id: string) {
    setSide('chats');
    setMain('chat');
    setSelectedId(id);
  }

  function openSettings(s: SettingsSection | null = null) {
    setSide('settings');
    if (s) {
      setSection(s);
      setMain('settings');
    }
  }

  function backToChatsAll() {
    setSide('chats');
    setMain('chat');
  }

  const onJumped = useCallback(() => setJumpTo(null), []);

  return (
    <div className="flex h-full flex-col">
      <EnvBanner />
      <ConnectionBanner status={status} />

      <div className="flex flex-1 overflow-hidden">
        {/* Side bar: every section one click away (instead of a ⋮ menu) */}
        <nav data-note-anchor="side-bar" className="flex w-[64px] shrink-0 flex-col items-center gap-1 border-r border-black/[0.08] bg-[#f0f2f5] py-3">
          <RailButton label="Chats" active={side === 'chats' && main === 'chat'} onClick={backToChatsAll}>
            <MessageCircle {...HI} />
          </RailButton>
          {features.starMessages && (
            <RailButton label="Starred" active={side === 'starred'} onClick={() => { setSide('starred'); if (main === 'settings') setMain('chat'); }}>
              <Star {...HI} />
            </RailButton>
          )}
          {features.aiAgent && (
            <RailButton label="Ask AI" active={askOpen} onClick={() => setAskOpen((v) => !v)}>
              <MessageCircleQuestion {...HI} />
            </RailButton>
          )}
          {features.templateManager && (
            <RailButton label="Templates" active={main === 'templates'} onClick={() => { setSide('chats'); setMain('templates'); }}>
              <FileText {...HI} />
            </RailButton>
          )}
          {features.bulkSend && (
            <RailButton label="Bulk send" active={main === 'bulk'} onClick={() => { setSide('chats'); setMain('bulk'); }}>
              <Megaphone {...HI} />
            </RailButton>
          )}
          <div className="flex-1" />
          <RailButton label={muted ? 'Sounds off' : 'Sounds on'} onClick={toggleMute}>
            {muted ? <BellOff {...HI} /> : <Bell {...HI} />}
          </RailButton>
          <RailButton label="Settings" active={side === 'settings'} onClick={() => openSettings()}>
            <SettingsIcon {...HI} />
          </RailButton>
          <RailButton label="Sign out" onClick={() => void logout()}>
            <LogOut {...HI} />
          </RailButton>
        </nav>
        {/* Left column: chat list, or a side bar (settings, starred) in its place */}
        <aside
          data-note-anchor="left-column"
          style={{ width: leftWidth }}
          className="relative flex shrink-0 flex-col border-r border-gray-200 bg-chat-list"
        >
          {/* Drag the edge to make the panel wider or narrower; double-click resets it. */}
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize panel"
            title="Drag to resize · double-click to reset"
            onPointerDown={startDrag}
            onDoubleClick={resetWidth}
            className={
              'group absolute -right-1.5 top-0 z-20 flex h-full w-3 cursor-col-resize justify-center'
            }
          >
            <span className={'h-full w-0.5 transition ' + (dragging ? 'bg-brand-link' : 'bg-transparent group-hover:bg-brand-link/50')} />
          </div>
          <header className="flex h-[52px] shrink-0 items-center gap-3 bg-brand-primary px-4 text-white">
            <span className="flex-1 truncate text-[14px] font-medium">
              {side === 'settings' ? 'Settings' : side === 'starred' ? 'Starred messages' : 'Chats'}
            </span>
            {side === 'chats' && <span className="truncate text-xs text-white/75">{user?.email}</span>}
          </header>
          <ErrorBoundary resetKey={side} label="The list hit a problem.">
          {side === 'chats' && (
            <ChatList
              selectedId={main === 'chat' ? selectedId : null}
              onSelect={openChat}
              onOpenMessage={(conversationId, messageId) => {
                setMain('chat');
                setSelectedId(conversationId);
                setJumpTo(messageId);
              }}
            />
          )}
          {side === 'settings' && (
            <SettingsNav
              active={main === 'settings' ? section : null}
              onPick={(s) => {
                setSection(s);
                setMain('settings');
              }}
            />
          )}
          {side === 'starred' && (
            <StarredList
              onOpen={(conversationId, messageId) => {
                setMain('chat');
                setSelectedId(conversationId);
                setJumpTo(messageId);
              }}
            />
          )}
          </ErrorBoundary>
        </aside>

        {/* Main area */}
        <main data-note-anchor="main-area" className="min-w-0 flex-1 chat-canvas">
          <ErrorBoundary resetKey={`${main}:${section ?? ''}:${selectedId ?? ''}`}>
          {main === 'chat' && (
            <ConversationView
              conversationId={selectedId}
              jumpTo={jumpTo}
              onJumped={onJumped}
              onLeave={() => setSelectedId(null)}
              onOpenSettings={(s) => openSettings(s)}
              onOpenChat={openChat}
            />
          )}
          {main === 'settings' && section && <SettingsContent section={section} />}
          {main === 'settings' && !section && <EmptyMain text="Choose a setting on the left." />}
          {(main === 'templates' || main === 'bulk') && (
            <div className="relative h-full">
              <button
                type="button"
                onClick={() => setMain('chat')}
                title="Close"
                className="absolute right-4 top-3.5 z-10 flex h-8 w-8 items-center justify-center rounded-full text-ink-muted hover:bg-black/5 hover:text-ink"
              >
                <X size={20} strokeWidth={1.8} />
              </button>
              <PageHost>
                {main === 'templates' ? <TemplateManager onClose={() => setMain('chat')} /> : <BulkSendModal onClose={() => setMain('chat')} />}
              </PageHost>
            </div>
          )}
          </ErrorBoundary>
        </main>

        {/* Ask AI side bar */}
        {askOpen && features.aiAgent && <AskAiPanel conversationId={main === 'chat' ? selectedId : null} onClose={() => setAskOpen(false)} />}
      </div>
    </div>
  );
}

const LEFT_WIDTH_KEY = 'wweb.leftWidth';
const LEFT_DEFAULT = 360;
const LEFT_MIN = 280;
const LEFT_MAX = 640;

const clampWidth = (w: number) => Math.round(Math.min(LEFT_MAX, Math.max(LEFT_MIN, w)));

/** Width of the left panel, changed by dragging its edge and remembered in this browser. */
function useResizableWidth() {
  const [width, setWidth] = useState<number>(() => {
    try {
      const v = Number(localStorage.getItem(LEFT_WIDTH_KEY));
      return v ? clampWidth(v) : LEFT_DEFAULT;
    } catch {
      return LEFT_DEFAULT;
    }
  });
  const [dragging, setDragging] = useState(false);

  const remember = (w: number) => {
    try {
      localStorage.setItem(LEFT_WIDTH_KEY, String(w));
    } catch {
      /* private mode — the width just isn't remembered */
    }
  };

  const startDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = width;
    let last = startW;
    setDragging(true);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    const onMove = (ev: PointerEvent) => {
      last = clampWidth(startW + ev.clientX - startX);
      setWidth(last);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      setDragging(false);
      remember(last);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const resetWidth = () => {
    setWidth(LEFT_DEFAULT);
    remember(LEFT_DEFAULT);
  };

  return { width, startDrag, resetWidth, dragging };
}

/** One item of the left side bar: icon with its name underneath. */
function RailButton({ label, active, onClick, children }: { label: string; active?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      className={
        'flex w-[56px] flex-col items-center gap-0.5 rounded-xl py-1.5 transition ' +
        (active ? 'bg-black/[0.08] text-brand-primary' : 'text-ink-muted hover:bg-black/[0.05] hover:text-ink')
      }
    >
      {children}
      <span className="text-[10px] leading-tight">{label}</span>
    </button>
  );
}

function EmptyMain({ text }: { text: string }) {
  return <div className="flex h-full items-center justify-center bg-[#f0f2f5] text-sm text-ink-muted">{text}</div>;
}

/** Orange bar on a test (staging) copy, so it is never mistaken for the real app. */
function EnvBanner() {
  const [label, setLabel] = useState<string | null>(null);
  useEffect(() => {
    api<{ config?: { envLabel?: string | null } }>('/api/auth/me')
      .then((r) => {
        const l = r.config?.envLabel ?? null;
        setLabel(l);
        if (l && !document.title.startsWith(`[${l}]`)) document.title = `[${l}] ${document.title}`;
      })
      .catch(() => undefined);
  }, []);
  if (!label) return null;
  return (
    <div className="bg-amber-500 px-4 py-0.5 text-center text-xs font-semibold tracking-wide text-white">
      {label} ENVIRONMENT — messages here go to the Twilio sandbox, not to real customers ·{' '}
      {/* Only meaningful when staging shares the production domain (docs/05-staging.md). */}
      <a href="/staging-off" className="underline hover:no-underline">
        back to the real app
      </a>
    </div>
  );
}

function ConnectionBanner({ status }: { status: 'connecting' | 'connected' | 'disconnected' }) {
  if (status === 'connected') return null;
  return (
    <div
      className={
        'px-4 py-1 text-center text-xs font-medium ' +
        (status === 'connecting' ? 'bg-yellow-100 text-yellow-900' : 'bg-red-100 text-red-900')
      }
    >
      {status === 'connecting' ? 'Reconnecting…' : 'Offline — messages cannot be sent right now.'}
    </div>
  );
}
