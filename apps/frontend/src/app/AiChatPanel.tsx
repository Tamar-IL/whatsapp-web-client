/**
 * Side bar for the AI agent of ONE chat, opened from the chat header.
 * Everything for this chat in one place: on/off, reply-by-itself or draft,
 * instructions, what to know about the customer, model, which actions it may
 * use, when it is active, and a "test answer" button.
 */
import { useEffect, useState } from 'react';
import { Headset, FlaskConical, Info } from 'lucide-react';
import { api } from '../api/client';
import { useAppData } from './AppData';
import { CloseButton, ErrorNote, Field, GhostButton, InfoNote, PrimaryButton, Segmented, Toggle, inputCls, toLocalInput, Select } from './ui';

export interface AiConfig {
  enabled: boolean;
  mode: 'auto' | 'suggest';
  instructions: string;
  customerInfo: string;
  rangeType: 'always' | 'temporary';
  activeFrom: string | null;
  activeUntil: string | null;
  useBusinessHours: 'any' | 'inside' | 'outside';
  maxRepliesPerDay: number | null;
  model: string | null;
  actionIds: string[] | null;
}

interface ActionRow {
  id: string;
  title: string;
  description: string;
  enabled: boolean;
  allowInCustomerChats: boolean;
}

export function AiChatPanel({
  conversationId,
  chatName,
  paused,
  onClose,
  onChanged,
  onOpenSettings,
  enabledHint,
}: {
  /** The chat's AI on/off as the header shows it — when it changes elsewhere, reload. */
  enabledHint?: boolean;
  conversationId: string;
  chatName: string;
  paused: string | null;
  onClose: () => void;
  onChanged: () => void;
  onOpenSettings?: (section: 'ai' | 'actions') => void;
}) {
  const { settings, models, toast } = useAppData();
  const [cfg, setCfg] = useState<AiConfig | null>(null);
  const [saved, setSaved] = useState<AiConfig | null>(null);
  const [blocked, setBlocked] = useState<string | null>(null);
  const [sentToday, setSentToday] = useState(0);
  const [actions, setActions] = useState<ActionRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<{ action: string; reply: string; reason: string; actionsUsed?: Array<{ action: string; ok: boolean }> } | null>(null);

  async function load() {
    const r = await api<{ config: AiConfig; blocked: string | null; sentToday: number }>(`/api/ai/chats/${conversationId}`);
    setCfg(r.config);
    setSaved(r.config);
    setBlocked(r.blocked);
    setSentToday(r.sentToday);
  }

  // The header switch changed the agent: pick up the new on/off without losing edits.
  useEffect(() => {
    if (enabledHint === undefined) return;
    setCfg((p) => (p && p.enabled !== enabledHint ? { ...p, enabled: enabledHint } : p));
    setSaved((p) => (p && p.enabled !== enabledHint ? { ...p, enabled: enabledHint } : p));
    api<{ blocked: string | null }>(`/api/ai/chats/${conversationId}`)
      .then((r) => setBlocked(r.blocked))
      .catch(() => undefined);
  }, [enabledHint, conversationId]);

  useEffect(() => {
    setCfg(null);
    setTest(null);
    setError(null);
    load().catch((e: Error) => setError(e.message));
    api<{ actions: ActionRow[] }>('/api/ai/actions')
      .then((r) => setActions(r.actions.filter((a) => a.enabled)))
      .catch(() => setActions([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId]);

  const set = <K extends keyof AiConfig>(k: K, v: AiConfig[K]) => setCfg((p) => (p ? { ...p, [k]: v } : p));
  const dirty = JSON.stringify(cfg) !== JSON.stringify(saved);

  async function toggle(enabled: boolean) {
    try {
      const r = await api<{ config: AiConfig; blocked: string | null; masterTurnedOn: boolean }>(`/api/ai/chats/${conversationId}/toggle`, {
        method: 'POST',
        body: { enabled },
      });
      setCfg((p) => (p ? { ...p, enabled: r.config.enabled } : r.config));
      setSaved((p) => (p ? { ...p, enabled: r.config.enabled } : r.config));
      setBlocked(r.blocked);
      if (r.masterTurnedOn) toast('AI was switched on for the app as well', 'info');
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function save() {
    if (!cfg) return;
    setSaving(true);
    setError(null);
    try {
      const r = await api<{ config: AiConfig; blocked: string | null }>(`/api/ai/chats/${conversationId}`, { method: 'PUT', body: cfg });
      setCfg(r.config);
      setSaved(r.config);
      setBlocked(r.blocked);
      onChanged();
      toast('Saved', 'ok');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function runTest() {
    setTesting(true);
    setTest(null);
    setError(null);
    try {
      if (dirty) await save();
      const r = await api<{ decision: { action: string; reply: string; reason: string; actionsUsed?: Array<{ action: string; ok: boolean }> } }>(
        `/api/ai/chats/${conversationId}/draft`,
        { method: 'POST', body: {} },
      );
      setTest(r.decision);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setTesting(false);
    }
  }

  async function resume() {
    await api(`/api/conversations/${conversationId}`, { method: 'PATCH', body: { resumeAi: true } }).catch(() => undefined);
    await load();
    onChanged();
  }

  function quickRange(days: number) {
    setCfg((p) => (p ? { ...p, rangeType: 'temporary', activeFrom: new Date().toISOString(), activeUntil: new Date(Date.now() + days * 86_400_000).toISOString() } : p));
  }

  const isPaused = paused && new Date(paused) > new Date();
  const customerActions = cfg?.actionIds === null;

  return (
    <aside className="flex w-[380px] shrink-0 flex-col border-l border-black/10 bg-[#f0f2f5]">
      <header className="flex h-[59px] items-center gap-3 border-b border-black/10 px-3">
        <CloseButton onClick={onClose} />
        <div className="min-w-0">
          <div className="font-medium text-ink">AI agent</div>
          <div className="truncate text-xs text-ink-muted">{chatName}</div>
        </div>
      </header>

      {!cfg ? (
        <div className="p-6 text-sm text-ink-muted">{error ?? 'Loading…'}</div>
      ) : (
        <div className="scroll-thin flex-1 overflow-y-auto">
          {/* On / off */}
          <section className="bg-white px-5 py-4">
            <div className="flex items-center gap-3">
              <span className={'flex h-10 w-10 items-center justify-center rounded-full ' + (cfg.enabled && !blocked ? 'bg-brand-action/15 text-brand-primary' : 'bg-black/5 text-ink-muted')}>
                <Headset size={22} strokeWidth={1.8} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-[0.9375rem] text-ink">{cfg.enabled ? 'On in this chat' : 'Off in this chat'}</div>
                <div className="text-xs text-ink-muted">
                  {cfg.enabled ? (blocked ? `Not answering now — ${blocked}` : `Active · ${sentToday} AI repl${sentToday === 1 ? 'y' : 'ies'} today`) : 'You answer this chat yourself.'}
                </div>
              </div>
              <Toggle checked={cfg.enabled} onChange={(v) => void toggle(v)} />
            </div>
            {isPaused && cfg.enabled && (
              <InfoNote>
                Paused because you replied by hand.{' '}
                <button type="button" className="font-medium text-brand-link hover:underline" onClick={() => void resume()}>
                  Resume now
                </button>
              </InfoNote>
            )}
            {!settings?.ai.hasApiKey && (
              <InfoNote tone="warn">
                No OpenAI key yet.{' '}
                <button type="button" className="font-medium underline" onClick={() => onOpenSettings?.('ai')}>
                  Add it in Settings
                </button>
              </InfoNote>
            )}
          </section>

          {/* Behaviour */}
          <section className="mt-2 bg-white px-5 py-4">
            <Field label="What should it do?">
              <Segmented
                value={cfg.mode}
                onChange={(v) => set('mode', v)}
                options={[
                  { value: 'auto', label: 'Reply by itself' },
                  { value: 'suggest', label: 'Draft — I send' },
                ]}
              />
            </Field>
            <Field label="Instructions for this chat" hint="e.g. “Offer a meeting next week, Sun–Tue mornings. Be brief.”">
              <textarea value={cfg.instructions} onChange={(e) => set('instructions', e.target.value)} rows={4} className={inputCls + ' resize-y'} dir="auto" />
            </Field>
            <Field label="Good to know about this customer" hint="History, preferences, what they ordered…">
              <textarea value={cfg.customerInfo} onChange={(e) => set('customerInfo', e.target.value)} rows={3} className={inputCls + ' resize-y'} dir="auto" />
            </Field>
            <Field label="Model">
              <Select
                value={cfg.model ?? ''}
                onChange={(v) => set('model', v || null)}
                options={[{ value: '', label: `Default (${settings?.ai.model ?? ''})` }, ...models.filter(Boolean).map((m) => ({ value: m, label: m }))]}
              />
            </Field>
          </section>

          {/* Actions */}
          <section className="mt-2 bg-white px-5 py-4">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-medium text-ink-muted">Actions it may use in this chat</span>
              <button type="button" className="text-xs text-brand-link hover:underline" onClick={() => onOpenSettings?.('actions')}>
                Manage
              </button>
            </div>
            {actions.length === 0 ? (
              <div className="text-xs text-ink-muted">No actions set up yet.</div>
            ) : (
              <>
                <Segmented
                  value={customerActions ? 'default' : 'custom'}
                  onChange={(v) => set('actionIds', v === 'default' ? null : actions.filter((a) => a.allowInCustomerChats).map((a) => a.id))}
                  options={[
                    { value: 'default', label: 'Standard' },
                    { value: 'custom', label: 'Choose for this chat' },
                  ]}
                />
                <div className="mt-2 flex flex-col gap-0.5">
                  {actions.map((a) => {
                    const on = customerActions ? a.allowInCustomerChats : cfg.actionIds!.includes(a.id);
                    return (
                      <label key={a.id} className={'flex items-start gap-2.5 rounded-lg px-2 py-1.5 ' + (customerActions ? 'opacity-70' : 'cursor-pointer hover:bg-black/[0.03]')}>
                        <input
                          type="checkbox"
                          checked={on}
                          disabled={customerActions}
                          onChange={(e) =>
                            set('actionIds', e.target.checked ? [...(cfg.actionIds ?? []), a.id] : (cfg.actionIds ?? []).filter((x) => x !== a.id))
                          }
                          className="mt-0.5 h-4 w-4 accent-[#128C7E]"
                        />
                        <span className="min-w-0">
                          <span className="block text-sm text-ink">{a.title}</span>
                          {a.description && <span className="block truncate text-[0.6875rem] text-ink-muted">{a.description}</span>}
                        </span>
                      </label>
                    );
                  })}
                </div>
                {customerActions && <div className="mt-1 text-[0.6875rem] text-ink-muted">Standard = the actions marked “allowed in customer chats”.</div>}
              </>
            )}
          </section>

          {/* When */}
          <section className="mt-2 bg-white px-5 py-4">
            <Field label="When is it active?">
              <Segmented
                value={cfg.rangeType}
                onChange={(v) => set('rangeType', v)}
                options={[
                  { value: 'always', label: 'Permanent' },
                  { value: 'temporary', label: 'Temporary' },
                ]}
              />
            </Field>
            {cfg.rangeType === 'temporary' && (
              <div className="mb-3 rounded-lg bg-black/[0.03] p-2.5">
                <div className="mb-2 flex flex-wrap gap-1">
                  {[
                    ['Today', 1],
                    ['3 days', 3],
                    ['1 week', 7],
                    ['1 month', 30],
                  ].map(([l, d]) => (
                    <GhostButton key={l} small onClick={() => quickRange(Number(d))}>
                      {l}
                    </GhostButton>
                  ))}
                </div>
                <label className="mb-1 block text-[0.6875rem] text-ink-muted">From (empty = now)</label>
                <input
                  type="datetime-local"
                  value={cfg.activeFrom ? toLocalInput(new Date(cfg.activeFrom)) : ''}
                  onChange={(e) => set('activeFrom', e.target.value ? new Date(e.target.value).toISOString() : null)}
                  className={inputCls + ' mb-2'}
                />
                <label className="mb-1 block text-[0.6875rem] text-ink-muted">Until</label>
                <input
                  type="datetime-local"
                  value={cfg.activeUntil ? toLocalInput(new Date(cfg.activeUntil)) : ''}
                  onChange={(e) => set('activeUntil', e.target.value ? new Date(e.target.value).toISOString() : null)}
                  className={inputCls}
                />
              </div>
            )}
            <Field label="Business hours">
              <Select
                value={cfg.useBusinessHours}
                onChange={(v) => set('useBusinessHours', v)}
                options={[
                  { value: 'any' as AiConfig['useBusinessHours'], label: 'Any time' },
                  { value: 'outside' as AiConfig['useBusinessHours'], label: 'Only outside business hours' },
                  { value: 'inside' as AiConfig['useBusinessHours'], label: 'Only during business hours' },
                ]}
              />
            </Field>
            <Field label="Max AI replies per 24 hours" hint="Empty = no limit">
              <input
                type="number"
                min={1}
                value={cfg.maxRepliesPerDay ?? ''}
                onChange={(e) => set('maxRepliesPerDay', e.target.value ? Math.max(1, Number(e.target.value)) : null)}
                className={inputCls}
              />
            </Field>
          </section>

          {test && (
            <section className="mt-2 bg-white px-5 py-4 text-xs">
              <div className="mb-1 flex items-center gap-1.5 font-medium text-ink-muted">
                <FlaskConical size={13} />
                Test — {test.action === 'reply' ? 'would reply' : test.action === 'handoff' ? 'would hand over to you' : 'would not answer'} (nothing was sent)
              </div>
              {test.actionsUsed && test.actionsUsed.length > 0 && (
                <div className="mb-1 text-ink-muted">{test.actionsUsed.map((a) => `${a.ok ? '✓' : '✗'} ${a.action}`).join(' · ')}</div>
              )}
              {test.reply && <div dir="auto" className="whitespace-pre-wrap rounded-lg bg-chat-out px-2.5 py-1.5 text-sm text-ink">{test.reply}</div>}
              {test.reason && (
                <div className="mt-1 flex gap-1 text-ink-muted">
                  <Info size={12} className="mt-0.5 shrink-0" /> {test.reason}
                </div>
              )}
            </section>
          )}
          <div className="px-5"><ErrorNote>{error}</ErrorNote></div>
          <div className="h-4" />
        </div>
      )}

      {cfg && (
        <footer className="flex items-center justify-between gap-2 border-t border-black/10 bg-white px-4 py-3">
          <GhostButton small onClick={() => void runTest()} disabled={testing} title="Ask the AI what it would answer now — nothing is sent">
            <span className="flex items-center gap-1.5">
              <FlaskConical size={14} /> {testing ? 'Thinking…' : 'Test answer'}
            </span>
          </GhostButton>
          <PrimaryButton small onClick={() => void save()} disabled={!dirty || saving}>
            {saving ? 'Saving…' : 'Save'}
          </PrimaryButton>
        </footer>
      )}
    </aside>
  );
}
