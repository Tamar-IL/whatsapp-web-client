/**
 * Right-hand contact panel (opens from the chat header, like WhatsApp's
 * "Contact info"): photo, name, email, notes, labels, opt-out and the chat's
 * AI agent configuration.
 */
import { useEffect, useState } from 'react';
import { api } from '../api/client';
import { useAppData } from './AppData';
import { LabelPicker } from './LabelPicker';
import { BellRing, Headset, ChevronRight } from 'lucide-react';
import { CloseButton, ErrorNote, Field, LabelChip, PrimaryButton, Toggle, inputCls } from './ui';
import { RingtonePicker } from './SettingsModal';
import type { ConversationListItem } from './ChatList';

export type ConversationDetail = ConversationListItem & {
  contact: ConversationListItem['contact'] & { email: string | null; optOut: boolean };
  aiPausedUntil: string | null;
  ringtone: string | null;
};

export function ContactPanel({
  detail,
  onClose,
  onChanged,
  onOpenAi,
}: {
  detail: ConversationDetail;
  onClose: () => void;
  onChanged: () => void;
  onOpenAi?: () => void;
}) {
  const { features, toast, recordUndo } = useAppData();
  const c = detail.contact;
  const [name, setName] = useState(c.displayName ?? '');
  const [email, setEmail] = useState(c.email ?? '');
  const [notes, setNotes] = useState(c.notes ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showLabels, setShowLabels] = useState(false);

  useEffect(() => {
    setName(c.displayName ?? '');
    setEmail(c.email ?? '');
    setNotes(c.notes ?? '');
  }, [c.id, c.displayName, c.email, c.notes]);

  const dirty = name !== (c.displayName ?? '') || email !== (c.email ?? '') || notes !== (c.notes ?? '');

  async function save() {
    setSaving(true);
    setError(null);
    try {
      await api(`/api/contacts/${c.id}`, { method: 'PATCH', body: { displayName: name, email, notes } });
      onChanged();
      toast('Contact saved', 'ok');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function removeLabel(labelId: string) {
    const id = detail.id;
    const before = detail.labels.map((l) => l.id);
    const after = before.filter((x) => x !== labelId);
    const put = async (labelIds: string[]) => {
      await api(`/api/conversations/${id}/labels`, { method: 'PUT', body: { labelIds } });
      onChanged();
    };
    try {
      await put(after);
      const name = detail.labels.find((l) => l.id === labelId)?.name;
      recordUndo({ label: name ? `Label “${name}” removed` : 'Label removed', undo: () => put(before), redo: () => put(after) });
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function setRingtone(v: string | null) {
    try {
      await api(`/api/conversations/${detail.id}`, { method: 'PATCH', body: { ringtone: v } });
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function setOptOut(v: boolean) {
    try {
      await api(`/api/contacts/${c.id}`, { method: 'PATCH', body: { optOut: v } });
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const shownName = c.displayName ?? c.profileName ?? c.phoneNumber;

  return (
    <aside className="flex w-[360px] shrink-0 flex-col border-l border-black/10 bg-[#f0f2f5]">
      <header className="flex items-center gap-3 border-b border-black/10 bg-[#f0f2f5] px-4 py-3">
        <CloseButton onClick={onClose} />
        <span className="font-medium text-ink">Contact info</span>
      </header>
      <div className="scroll-thin flex-1 overflow-y-auto">
        {/* Identity */}
        <section className="flex flex-col items-center bg-white px-6 py-5">
          <div className="text-lg text-ink">{shownName}</div>
          <div className="text-sm text-ink-muted" dir="ltr">
            {c.phoneNumber}
          </div>
          {c.profileName && c.displayName && c.profileName !== c.displayName && (
            <div className="text-xs text-ink-muted">WhatsApp name: ~{c.profileName}</div>
          )}
        </section>

        {/* Details */}
        <section className="mt-2 bg-white px-5 py-4">
          <Field label="Name (shown to you only)">
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder={c.profileName ?? 'Name'} className={inputCls} />
          </Field>
          {features.contactNotes && (
            <>
              <Field label="Email">
                <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" className={inputCls} dir="ltr" />
              </Field>
              <Field label="Notes" hint="Private. The AI agent can read these too.">
                <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={4} className={inputCls + ' resize-y'} placeholder="Anything worth remembering about this customer" />
              </Field>
            </>
          )}
          <div className="flex justify-end">
            <PrimaryButton small onClick={() => void save()} disabled={!dirty || saving}>
              {saving ? 'Saving…' : 'Save'}
            </PrimaryButton>
          </div>
          <ErrorNote>{error}</ErrorNote>
        </section>

        {features.labels && (
          <section className="mt-2 bg-white px-5 py-4">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-sm text-ink-muted">Labels</span>
              <button type="button" className="text-xs text-brand-link hover:underline" onClick={() => setShowLabels(true)}>
                Edit
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {detail.labels.length === 0 && <span className="text-xs text-ink-muted">No labels</span>}
              {detail.labels.map((l) => (
                <LabelChip key={l.id} large name={l.name} color={l.color} onRemove={() => void removeLabel(l.id)} />
              ))}
            </div>
          </section>
        )}

        {features.aiAgent && onOpenAi && (
          <section className="mt-2 bg-white px-5 py-3">
            <button type="button" onClick={onOpenAi} className="flex w-full items-center gap-3 text-left">
              <Headset size={20} strokeWidth={1.8} className="text-ink-muted" />
              <span className="flex-1">
                <span className="block text-[0.9375rem] text-ink">AI agent</span>
                <span className="block text-xs text-ink-muted">{detail.ai?.enabled ? (detail.ai.activeNow ? 'On' : 'On, outside its dates') : 'Off'}</span>
              </span>
              <ChevronRight size={18} className="text-ink-muted" />
            </button>
          </section>
        )}

        <section className="mt-2 bg-white px-5 py-4">
          <div className="mb-2 flex items-center gap-2 text-sm text-ink-muted">
            <BellRing size={16} /> Notification sound
          </div>
          <RingtonePicker value={detail.ringtone ?? null} onChange={(v) => void setRingtone(v)} allowDefault />
        </section>

        <section className="mt-2 bg-white px-5 py-3">
          <Toggle
            checked={c.optOut}
            onChange={(v) => void setOptOut(v)}
            label={<span className="text-red-600">Opted out</span>}
            hint="Stops bulk sends, the away message and the AI agent for this customer."
          />
        </section>
        <div className="h-6" />
      </div>
      {showLabels && (
        <LabelPicker conversationId={detail.id} selected={detail.labels.map((l) => l.id)} onClose={() => setShowLabels(false)} onSaved={onChanged} />
      )}
    </aside>
  );
}
