/**
 * Choose which labels a chat — or a single message — carries. New labels can
 * be created inline; a label's type says whether it is for chats, messages or
 * both, and only the labels that fit are offered.
 */
import { useState } from 'react';
import { api } from '../api/client';
import { labelFits, useAppData, type LabelScope } from './AppData';
import { ErrorNote, GhostButton, Modal, PrimaryButton, Segmented, inputCls } from './ui';

/** Strong colours (white text). */
export const STRONG_COLORS = ['#128C7E', '#25D366', '#34B7F1', '#7E57C2', '#EF6C00', '#E53935', '#C2185B', '#FBC02D', '#5D4037', '#546E7A'];
/** Soft pastel colours (dark text). */
export const PASTEL_COLORS = ['#B9E4C9', '#C7EBD9', '#BFE3F5', '#C9D7F8', '#DCCCF5', '#F5CCE6', '#F8C8C8', '#FAD7B5', '#FBEAA8', '#E3E8EC'];
export const LABEL_COLORS = [...STRONG_COLORS, ...PASTEL_COLORS];

export const SCOPE_OPTIONS: Array<{ value: LabelScope; label: string }> = [
  { value: 'chat', label: 'Chats' },
  { value: 'message', label: 'Messages' },
  { value: 'both', label: 'Both' },
];

export const SCOPE_NAMES: Record<LabelScope, string> = { chat: 'Chats', message: 'Messages', both: 'Chats & messages' };

type SavedLabel = { id: string; name: string; color: string };

export function LabelPicker({
  conversationId,
  messageId,
  selected,
  onClose,
  onSaved,
  onSavedLabels,
}: {
  /** Labels for a chat… */
  conversationId?: string;
  /** …or for one message. */
  messageId?: string;
  selected: string[];
  onClose: () => void;
  onSaved?: () => void;
  /** For a message: the labels it now carries. */
  onSavedLabels?: (labels: SavedLabel[]) => void;
}) {
  const target: 'chat' | 'message' = messageId ? 'message' : 'chat';
  const { labels: all, reloadLabels, recordUndo } = useAppData();
  const labels = all.filter((l) => labelFits(l, target));
  const [chosen, setChosen] = useState<Set<string>>(new Set(selected));
  const [newName, setNewName] = useState('');
  const [newColor, setNewColor] = useState(LABEL_COLORS[0]!);
  const [newScope, setNewScope] = useState<LabelScope>(target);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  function toggle(id: string) {
    setChosen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function create() {
    if (!newName.trim()) return;
    setError(null);
    try {
      const r = await api<{ label: { id: string } }>('/api/labels', {
        method: 'POST',
        body: { name: newName.trim(), color: newColor, scope: newScope },
      });
      await reloadLabels();
      if (labelFits({ scope: newScope }, target)) setChosen((p) => new Set(p).add(r.label.id));
      setNewName('');
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const ids = [...chosen].filter((id) => labels.some((l) => l.id === id));
      // Undo puts back exactly what was there before (including labels of the
      // other kind this picker doesn't show). Server events refresh the views.
      const put = (labelIds: string[]) =>
        messageId
          ? api<{ labels: SavedLabel[] }>(`/api/messages/${messageId}/labels`, { method: 'PUT', body: { labelIds } })
          : api(`/api/conversations/${conversationId}/labels`, { method: 'PUT', body: { labelIds } });
      const before = [...selected];
      const r = await put(ids);
      if (messageId) onSavedLabels?.((r as { labels: SavedLabel[] }).labels);
      const same = before.length === ids.length && before.every((x) => ids.includes(x));
      if (!same) recordUndo({ label: 'Labels changed', undo: () => put(before), redo: () => put(ids) });
      onSaved?.();
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      title={target === 'message' ? 'Message labels' : 'Labels'}
      subtitle={target === 'message' ? 'Tag this message, then find it from the label in the chat list.' : 'Group chats, then filter the list by label.'}
      onClose={onClose}
      footer={
        <>
          <GhostButton onClick={onClose}>Cancel</GhostButton>
          <PrimaryButton onClick={() => void save()} disabled={saving}>
            {saving ? 'Saving…' : 'Save'}
          </PrimaryButton>
        </>
      }
    >
      {labels.length === 0 && (
        <p className="mb-3 text-sm text-ink-muted">
          No {target === 'message' ? 'message' : 'chat'} labels yet — create the first one below.
        </p>
      )}
      <div className="mb-4 flex flex-col gap-1">
        {labels.map((l) => (
          <label key={l.id} className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-black/5">
            <input type="checkbox" checked={chosen.has(l.id)} onChange={() => toggle(l.id)} className="h-4 w-4 accent-[#128C7E]" />
            <span className="h-3 w-3 rounded-full" style={{ backgroundColor: l.color }} />
            <span className="flex-1 text-sm text-ink">{l.name}</span>
            {(l.scope ?? 'chat') === 'both' && <span className="text-[0.625rem] text-ink-muted">chats & messages</span>}
          </label>
        ))}
      </div>
      <div className="rounded-xl border border-gray-200 p-3">
        <div className="mb-2 text-xs font-medium text-ink-muted">New label</div>
        <div className="flex gap-2">
          <input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), void create())}
            placeholder={target === 'message' ? 'e.g. Task, Order, To check' : 'e.g. VIP, New customer, Waiting for payment'}
            maxLength={40}
            className={inputCls}
          />
          <PrimaryButton small onClick={() => void create()} disabled={!newName.trim()}>
            Add
          </PrimaryButton>
        </div>
        <ScopeRow value={newScope} onChange={setNewScope} />
        <ColorRow value={newColor} onChange={setNewColor} />
      </div>
      <ErrorNote>{error}</ErrorNote>
    </Modal>
  );
}

/** "Use for: Chats / Messages / Both". */
export function ScopeRow({ value, onChange }: { value: LabelScope; onChange: (v: LabelScope) => void }) {
  return (
    <div className="mt-2 flex items-center gap-2">
      <span className="shrink-0 text-xs text-ink-muted">Use for</span>
      <div className="w-64">
        <Segmented value={value} onChange={onChange} options={SCOPE_OPTIONS} />
      </div>
    </div>
  );
}

export function ColorRow({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  return (
    <div className="mt-2 flex flex-col gap-1.5">
      {[STRONG_COLORS, PASTEL_COLORS].map((row, i) => (
        <div key={i} className="flex flex-wrap gap-1.5">
          {row.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => onChange(c)}
              className={'h-6 w-6 rounded-full ring-offset-2 ' + (value === c ? 'ring-2 ring-brand-primary' : '')}
              style={{ backgroundColor: c }}
              title={i ? 'Pastel' : c}
            />
          ))}
        </div>
      ))}
    </div>
  );
}
