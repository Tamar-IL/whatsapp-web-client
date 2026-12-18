/**
 * "Email this media to me" action.
 *
 * Replaces the old direct-download link: instead of opening the file in the
 * browser (where NetFree swaps it for a block page), it asks the server to mail
 * the file as an attachment. The bytes never pass through the filtered browser.
 *
 * Clicking opens a small composer for an optional note, which is mailed with the
 * file — in the subject and at the top of the body. Without it, several voice
 * notes from the same contact arrive in the inbox looking identical.
 */
import { useEffect, useRef, useState } from 'react';
import { api } from '../api/client';
import { useAppData } from './AppData';
import { copyText } from './ui';

type State = 'idle' | 'composing' | 'sending' | 'done' | 'error';

/** Matches the server's cap so the input can't submit something it will reject. */
const NOTE_MAX = 500;

export function EmailMediaButton({
  messageId,
  label = 'Email to me',
  className,
}: {
  messageId: string;
  label?: string;
  className?: string;
}) {
  const [state, setState] = useState<State>('idle');
  const [status, setStatus] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  // Focus the field as it opens — the click that opened it was the intent to type.
  useEffect(() => {
    if (state === 'composing') inputRef.current?.focus();
  }, [state]);

  async function send() {
    if (state === 'sending') return;
    setState('sending');
    setStatus(null);
    try {
      const trimmed = note.trim();
      const r = await api<{ ok: boolean; to: string }>(`/api/media/${messageId}/email`, {
        method: 'POST',
        body: trimmed ? { note: trimmed } : {},
      });
      setState('done');
      setStatus(`Sent to ${r.to}`);
      setNote('');
    } catch (e) {
      setState('error');
      setStatus((e as Error)?.message ?? 'Could not send email.');
    }
  }

  if (state === 'composing' || state === 'sending') {
    const sending = state === 'sending';
    return (
      <span className="inline-flex items-center gap-1">
        <input
          ref={inputRef}
          value={note}
          maxLength={NOTE_MAX}
          disabled={sending}
          onChange={(e) => setNote(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void send();
            } else if (e.key === 'Escape') {
              setState('idle');
              setNote('');
            }
          }}
          placeholder="Add a note (optional)"
          aria-label="Note to send with the file"
          className="w-52 rounded-full border border-black/15 bg-white px-3.5 py-1.5 text-xs
                     outline-none transition focus:border-brand-primary
                     focus:ring-1 focus:ring-brand-primary disabled:opacity-60"
        />
        <button
          type="button"
          onClick={() => void send()}
          disabled={sending}
          className="rounded-full bg-brand-primary px-4 py-1.5 text-xs font-medium text-white
                     transition hover:opacity-90 disabled:opacity-60"
        >
          {sending ? 'Sending…' : 'Send'}
        </button>
        {!sending && (
          <button
            type="button"
            onClick={() => {
              setState('idle');
              setNote('');
            }}
            title="Cancel"
            className="rounded-full px-2 py-1.5 text-xs text-ink-muted transition hover:bg-black/5 hover:text-ink"
          >
            ✕
          </button>
        )}
      </span>
    );
  }

  const text = state === 'done' ? '✓ Emailed' : state === 'error' ? 'Retry email' : label;

  return (
    <span className="inline-flex items-center gap-1.5">
      <button
        type="button"
        onClick={() => {
          setStatus(null);
          setState('composing');
        }}
        title={status ?? label}
        className={className ?? 'text-brand-link underline disabled:opacity-60'}
      >
        {text}
      </button>
      {status && <span className={state === 'error' ? 'text-red-500' : 'text-ink-muted'}>{status}</span>}
    </span>
  );
}

/**
 * "Copy link" for MailerLite: gets a permanent public link to this file and
 * copies it. MailerLite's API cannot upload files, but its File manager and
 * image blocks can take an image from a URL — paste the link there.
 */
export function CopyMediaLinkButton({ messageId }: { messageId: string }) {
  const { toast } = useAppData();
  const [busy, setBusy] = useState(false);
  async function run() {
    if (busy) return;
    setBusy(true);
    try {
      const r = await api<{ url: string }>(`/api/media/${messageId}/share-link`, { method: 'POST' });
      const ok = await copyText(r.url);
      toast(
        ok
          ? 'Link copied. In MailerLite: File manager → Upload → From URL, and paste it.'
          : `Copy this link: ${r.url}`,
        ok ? 'ok' : 'info',
      );
    } catch (e) {
      toast((e as Error).message || 'Could not make the link.', 'error');
    } finally {
      setBusy(false);
    }
  }
  return (
    <button
      type="button"
      onClick={() => void run()}
      disabled={busy}
      title="Copy a permanent link to this file, to paste into MailerLite (Upload → From URL)"
      className="text-brand-link underline disabled:opacity-60"
    >
      {busy ? 'Copying…' : '🔗 Copy link (MailerLite)'}
    </button>
  );
}
