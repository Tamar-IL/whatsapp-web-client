import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, Bell, BellOff, FileText, LogOut, Megaphone, MoreVertical, Settings as SettingsIcon, Sparkles, Star, X } from 'lucide-react';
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
import { Dropdown, IconButton, PageHost } from './ui';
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

const HI = { size: 20, strokeWidth: 1.8 } as const;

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

  function backToChats() {
    setSide('chats');
    if (main === 'settings') setMain('chat');
  }

  const onJumped = useCallback(() => setJumpTo(null), []);

  return (
    <div className="flex h-full flex-col">
      <EnvBanner />
      <ConnectionBanner status={status} />

      <div className="flex flex-1 overflow-hidden">
        {/* Left column: chat list, or a side bar (settings, starred) in its place */}
        <aside className="flex w-[360px] shrink-0 flex-col border-r border-gray-200 bg-chat-list">
          {side === 'chats' ? (
            <header className="flex items-center justify-between bg-brand-primary px-3 py-2 text-white">
              <span className="truncate pl-1 text-sm font-medium">{user?.email}</span>
              <div className="ml-2 flex shrink-0 items-center gap-0.5">
                {features.aiAgent && (
                  <IconButton light title="Ask AI" onClick={() => setAskOpen((v) => !v)}>
                    <Sparkles {...HI} />
                  </IconButton>
                )}
                {features.starMessages && (
                  <IconButton light title="Starred messages" onClick={() => setSide('starred')}>
                    <Star {...HI} />
                  </IconButton>
                )}
                <IconButton light title={muted ? 'Sounds off — click to turn on' : 'Sounds on — click to mute'} onClick={toggleMute}>
                  {muted ? <BellOff {...HI} /> : <Bell {...HI} />}
                </IconButton>
                <Dropdown
                  trigger={
                    <IconButton light title="Menu">
                      <MoreVertical {...HI} />
                    </IconButton>
                  }
                  items={[
                    { label: 'Templates', icon: <FileText size={16} />, hidden: !features.templateManager, onClick: () => setMain('templates') },
                    { label: 'Bulk send', icon: <Megaphone size={16} />, hidden: !features.bulkSend, onClick: () => setMain('bulk') },
                    { label: 'Settings', icon: <SettingsIcon size={16} />, onClick: () => openSettings() },
                    { label: 'Sign out', icon: <LogOut size={16} />, onClick: () => void logout() },
                  ]}
                />
              </div>
            </header>
          ) : (
            <header className="flex h-[52px] items-center gap-3 bg-brand-primary px-3 text-white">
              <IconButton light title="Back to chats" onClick={backToChats}>
                <ArrowLeft {...HI} />
              </IconButton>
              <span className="text-[15px] font-medium">{side === 'settings' ? 'Settings' : 'Starred messages'}</span>
            </header>
          )}
          {side === 'chats' && <ChatList selectedId={main === 'chat' ? selectedId : null} onSelect={openChat} />}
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
        </aside>

        {/* Main area */}
        <main className="min-w-0 flex-1 chat-canvas">
          {main === 'chat' && (
            <ConversationView
              conversationId={selectedId}
              jumpTo={jumpTo}
              onJumped={onJumped}
              onLeave={() => setSelectedId(null)}
              onOpenSettings={(s) => openSettings(s)}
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
        </main>

        {/* Ask AI side bar */}
        {askOpen && features.aiAgent && <AskAiPanel conversationId={main === 'chat' ? selectedId : null} onClose={() => setAskOpen(false)} />}
      </div>
    </div>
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
