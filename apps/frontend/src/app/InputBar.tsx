/**
 * Input bar — WhatsApp-style.
 *
 * Text: Enter sends, Shift+Enter newline; textarea auto-grows.
 * Formatting only on demand: highlight text for a B / I / S / </> bar, or use
 * Ctrl+B bold, Ctrl+I italic, Ctrl+Shift+X strike, Ctrl+Shift+M monospace
 * (same shortcuts as WhatsApp Web; they wrap the selection in WhatsApp markers).
 * Files: the paperclip STAGES a file (with a preview); it's only sent when you
 * press Send/Enter (optionally with the text as a caption). A × removes the stage.
 * Buttons: the 🔘 button attaches up to 3 quick-reply chips to the typed text.
 * 24h window closed → server returns 409 WINDOW_CLOSED → show template notice.
 * Saved replies: typing "/" at the start of a word opens the saved-reply picker.
 * ✨ asks the AI agent to draft a reply into the box (nothing is sent).
 * A staged file can be scheduled too (when "Schedule files" is on).
 */
import {
  type ChangeEvent,
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
  useEffect,
  useRef,
  useState,
} from 'react';
import { api, apiUpload, ApiError } from '../api/client';
import { EmojiPicker, emojiSticker } from './EmojiPicker';
import { TemplateModal } from './TemplateModal';
import { RichText } from '../lib/richText';
import type { ChatMessage } from './ConversationView';
import { useAppData } from './AppData';
import { Bold, Clock3, Code, FileText, Italic, ListChecks, Paperclip, SendHorizontal, Smile, Sparkles, Strikethrough } from 'lucide-react';


/**
 * Quick-reply limits, mirroring the server (twilio/quickReply.ts).
 *
 * Three is not an arbitrary UI choice: it is WhatsApp's cap for a quick-reply
 * sent WITHOUT Meta approval, which is the only kind this app sends. Going to
 * four would drag every button message into the approval queue.
 */
const MAX_BUTTONS = 3;
const MAX_BUTTON_CHARS = 20;
/** Twilio's cap on a quick-reply body — lower than the 4096 a plain text allows. */
const MAX_BUTTON_BODY_CHARS = 1024;

function newClientId(): string {
  return 'c_' + Math.random().toString(36).slice(2) + Date.now().toString(36);
}

/** Next future occurrence of a given wall-clock time (e.g. the next 08:00). */
function nextTimeAt(hour: number, minute = 0): Date {
  const d = new Date();
  d.setHours(hour, minute, 0, 0);
  if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
  return d;
}

/** Format a Date for a datetime-local input (local time, no timezone suffix). */
function toLocalInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Human label for a scheduled time, e.g. "Today 20:00" / "Tomorrow 08:00". */
function formatWhen(d: Date): string {
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const today = new Date();
  const tomorrow = new Date();
  tomorrow.setDate(today.getDate() + 1);
  const sameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (sameDay(d, today)) return `Today ${time}`;
  if (sameDay(d, tomorrow)) return `Tomorrow ${time}`;
  return `${d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })} ${time}`;
}

export function InputBar({
  conversationId,
  windowOpen,
  onSent,
  setWindowOpen,
  replyingTo,
  onCancelReply,
  inject,
}: {
  conversationId: string;
  windowOpen: boolean;
  onSent: (m: ChatMessage) => void;
  setWindowOpen: (open: boolean) => void;
  replyingTo: ChatMessage | null;
  onCancelReply: () => void;
  /** Text pushed in from outside (e.g. "Edit" on an AI draft). */
  inject?: { text: string; nonce: number } | null;
}) {
  const { features, savedReplies, toast } = useAppData();
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [staged, setStaged] = useState<File | null>(null);
  const [stagedPreview, setStagedPreview] = useState<string | null>(null);
  const [showSchedule, setShowSchedule] = useState(false);
  const [scheduling, setScheduling] = useState(false);
  const [customWhen, setCustomWhen] = useState('');
  const [showEmoji, setShowEmoji] = useState(false);
  const [showTemplates, setShowTemplates] = useState(false);
  const [showButtons, setShowButtons] = useState(false);
  const [buttonLabels, setButtonLabels] = useState<string[]>(['']);
  const [sendingButtons, setSendingButtons] = useState(false);
  const [drafting, setDrafting] = useState(false);
  /** Text is highlighted in the box → show the formatting bar. */
  const [selection, setSelection] = useState(false);
  /** You used formatting in this message → show the preview. */
  const [formatted, setFormatted] = useState(false);
  const [slashIdx, setSlashIdx] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  /** A file is being dragged over the chat → show the drop overlay. */
  const [dragging, setDragging] = useState(false);
  const stageRef = useRef<(f: File) => void>(() => undefined);

  // Drop a file anywhere on the open chat (messages or the input) to attach it.
  useEffect(() => {
    const zone = formRef.current?.parentElement;
    if (!zone) return;
    let depth = 0;
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
    const onEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth += 1;
      setDragging(true);
    };
    const onOver = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };
    const onLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    };
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      const file = e.dataTransfer?.files?.[0];
      if (file) stageRef.current(file);
    };
    zone.addEventListener('dragenter', onEnter);
    zone.addEventListener('dragover', onOver);
    zone.addEventListener('dragleave', onLeave);
    zone.addEventListener('drop', onDrop);
    return () => {
      zone.removeEventListener('dragenter', onEnter);
      zone.removeEventListener('dragover', onOver);
      zone.removeEventListener('dragleave', onLeave);
      zone.removeEventListener('drop', onDrop);
    };
    // The form only exists while the 24h window is open.
  }, [windowOpen]);

  useEffect(() => {
    if (!inject) return;
    setText(inject.text);
    requestAnimationFrame(() => {
      autoGrow();
      taRef.current?.focus();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inject?.nonce]);

  /**
   * The "/word" being typed right before the caret, if any. Only a "/" at the
   * very start or after whitespace counts, so URLs and dates don't trigger it.
   */
  const slash = (() => {
    if (!features.savedReplies || !savedReplies.length) return null;
    const ta = taRef.current;
    const caret = ta?.selectionStart ?? text.length;
    const before = text.slice(0, caret);
    const m = before.match(/(^|\s)\/([\p{L}\p{N}_-]*)$/u);
    if (!m) return null;
    const term = m[2]!.toLowerCase();
    const matches = savedReplies.filter(
      (r) => r.shortcut.toLowerCase().startsWith(term) || (term.length > 1 && r.body.toLowerCase().includes(term)),
    );
    return matches.length ? { start: caret - term.length - 1, end: caret, matches } : null;
  })();

  useEffect(() => setSlashIdx(0), [slash?.matches.length]);

  function applySaved(body: string) {
    if (!slash) return;
    const next = text.slice(0, slash.start) + body + text.slice(slash.end);
    onChangeText(next);
    requestAnimationFrame(() => {
      const ta = taRef.current;
      if (!ta) return;
      ta.focus();
      const pos = slash.start + body.length;
      ta.setSelectionRange(pos, pos);
    });
  }

  async function aiDraft() {
    if (drafting) return;
    setDrafting(true);
    setError(null);
    try {
      const r = await api<{ decision: { action: string; reply: string; reason: string } }>(
        `/api/ai/chats/${conversationId}/draft`,
        { method: 'POST', body: text.trim() ? { instruction: `The operator started typing: "${text.trim()}". Write the full message in that spirit.` } : {} },
      );
      if (r.decision.reply) {
        onChangeText(r.decision.reply);
        requestAnimationFrame(() => taRef.current?.focus());
      } else {
        toast(
          r.decision.action === 'handoff'
            ? `The AI suggests you answer yourself: ${r.decision.reason}`
            : `The AI thinks no reply is needed${r.decision.reason ? `: ${r.decision.reason}` : '.'}`,
          'info',
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The AI could not write a draft.');
    } finally {
      setDrafting(false);
    }
  }

  // Close the emoji picker on Escape or a click outside it. Clicks inside any
  // emoji UI are ignored so the toggle button still works — otherwise mousedown
  // would close it and the click right after would reopen it.
  useEffect(() => {
    if (!showEmoji) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') setShowEmoji(false);
    };
    const onDown = (e: MouseEvent) => {
      if (!(e.target as Element | null)?.closest?.('[data-emoji-ui]')) setShowEmoji(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
    };
  }, [showEmoji]);

  /**
   * Insert an emoji at the caret (replacing any selection), rather than
   * appending. Someone who clicks into the middle of a sentence to add a 🙂
   * means it to land there.
   */
  function insertEmoji(emoji: string) {
    const ta = taRef.current;
    if (!ta) {
      onChangeText(text + emoji);
      return;
    }
    const start = ta.selectionStart ?? text.length;
    const end = ta.selectionEnd ?? start;
    onChangeText(text.slice(0, start) + emoji + text.slice(end));
    // Wait a frame: React has to write the new value before the caret can be
    // placed after the emoji, otherwise it snaps back to the old position.
    requestAnimationFrame(() => {
      ta.focus();
      const pos = start + emoji.length;
      ta.setSelectionRange(pos, pos);
    });
  }

  function autoGrow() {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = `${Math.min(ta.scrollHeight, 160)}px`;
  }
  function onChangeText(v: string) {
    setText(v);
    requestAnimationFrame(autoGrow);
  }
  function resetHeight() {
    const ta = taRef.current;
    if (ta) ta.style.height = 'auto';
    // The message box was emptied (sent / scheduled): formatting UI goes away.
    setFormatted(false);
    setSelection(false);
  }

  function onPickFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) stageFile(file);
  }

  function stageFile(file: File) {
    if (stagedPreview) URL.revokeObjectURL(stagedPreview);

    const mime = file.type || '';
    // WhatsApp doesn't support SVG images.
    if (mime === 'image/svg+xml') {
      setError("WhatsApp doesn't support SVG images. Please use a JPG or PNG.");
      return;
    }

    // Enforce per-type size limits up front (clear message before send).
    // Video is the exception: oversized clips are auto-compressed server-side to
    // fit WhatsApp's 16MB cap, so we allow large source files (up to the upload
    // cap) and only reject what's too big to even upload.
    const isImage = mime.startsWith('image/');
    const isVideo = mime.startsWith('video/');
    const isAudio = mime.startsWith('audio/');
    const limitMB = isImage ? 5 : isVideo ? 200 : isAudio ? 16 : 100;
    if (file.size > limitMB * 1024 * 1024) {
      const kind = isImage ? 'image' : isVideo ? 'video' : isAudio ? 'audio file' : 'file';
      setError(
        isVideo
          ? `This video is ${(file.size / 1024 / 1024).toFixed(0)} MB — too large to upload (max ${limitMB} MB). Trim it shorter and try again.`
          : `This ${kind} is ${(file.size / 1024 / 1024).toFixed(1)} MB — WhatsApp's limit is ${limitMB} MB. ` +
              (isImage ? 'Try compressing or resizing it.' : ''),
      );
      return;
    }

    setError(null);
    setStaged(file);
    setStagedPreview(isImage ? URL.createObjectURL(file) : null);
  }

  stageRef.current = stageFile;

  /** Paste an image / file from the clipboard into the message box. */
  function onPaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const file = Array.from(e.clipboardData.files ?? [])[0];
    if (!file) return;
    e.preventDefault();
    stageFile(file);
  }

  function clearStaged() {
    if (stagedPreview) URL.revokeObjectURL(stagedPreview);
    setStaged(null);
    setStagedPreview(null);
  }

  function handleApiError(err: unknown, fallback: string) {
    if (err instanceof ApiError && err.code === 'WINDOW_CLOSED') {
      setWindowOpen(false);
      setError(err.message);
    } else if (err instanceof ApiError) {
      setError(err.message);
    } else {
      setError(fallback);
    }
  }

  /** Send a sticker right away (a 512×512 WebP drawn from the emoji). */
  async function sendSticker(emoji: string) {
    if (sending) return;
    setSending(true);
    setError(null);
    try {
      const file = await emojiSticker(emoji);
      const form = new FormData();
      form.append('file', file);
      form.append('conversationId', conversationId);
      form.append('clientId', newClientId());
      const { message } = await apiUpload<{ message: ChatMessage }>('/api/messages/media', form);
      onSent(message);
      setShowEmoji(false);
    } catch (err) {
      handleApiError(err, err instanceof Error ? err.message : 'Could not send the sticker.');
    } finally {
      setSending(false);
    }
  }

  async function send(e?: FormEvent) {
    e?.preventDefault();
    if (sending) return;

    // A staged file takes priority; the text becomes its caption.
    if (staged) {
      setSending(true);
      setError(null);
      try {
        const form = new FormData();
        form.append('file', staged);
        form.append('conversationId', conversationId);
        form.append('clientId', newClientId());
        if (text.trim()) form.append('caption', text.trim());
        const { message } = await apiUpload<{ message: ChatMessage }>('/api/messages/media', form);
        onSent(message);
        setText('');
        resetHeight();
        clearStaged();
      } catch (err) {
        handleApiError(err, 'Could not send the file. Please try again.');
      } finally {
        setSending(false);
      }
      return;
    }

    const body = text.trim();
    if (!body) return;
    setSending(true);
    setError(null);
    try {
      const { message } = await api<{ message: ChatMessage }>('/api/messages', {
        method: 'POST',
        body: {
          conversationId,
          body,
          clientId: newClientId(),
          ...(replyingTo ? { replyToId: replyingTo.id } : {}),
        },
      });
      onSent(message);
      setText('');
      resetHeight();
      onCancelReply();
    } catch (err) {
      handleApiError(err, 'Could not send. Please try again.');
    } finally {
      setSending(false);
    }
  }

  async function schedule(when: Date) {
    const body = text.trim();
    if ((!body && !staged) || scheduling) return;
    if (when.getTime() <= Date.now() + 30 * 1000) {
      setError('Pick a time at least a minute from now.');
      return;
    }
    setScheduling(true);
    setError(null);
    if (staged) {
      try {
        const form = new FormData();
        form.append('file', staged);
        form.append('conversationId', conversationId);
        form.append('scheduledFor', when.toISOString());
        form.append('clientId', newClientId());
        if (body) form.append('caption', body);
        await apiUpload('/api/scheduled/media', form);
        setText('');
        resetHeight();
        clearStaged();
        setShowSchedule(false);
        setCustomWhen('');
      } catch (err) {
        handleApiError(err, 'Could not schedule the file. Please try again.');
      } finally {
        setScheduling(false);
      }
      return;
    }
    try {
      // The server emits a `scheduled.added` event that the scheduled-message
      // bar picks up, so we don't need to thread the result back up here.
      await api('/api/scheduled', {
        method: 'POST',
        body: {
          conversationId,
          body,
          scheduledFor: when.toISOString(),
          clientId: newClientId(),
          ...(replyingTo ? { replyToId: replyingTo.id } : {}),
        },
      });
      setText('');
      resetHeight();
      onCancelReply();
      setShowSchedule(false);
      setCustomWhen('');
    } catch (err) {
      handleApiError(err, 'Could not schedule the message. Please try again.');
    } finally {
      setScheduling(false);
    }
  }

  /**
   * Send the typed text with quick-reply chips attached.
   *
   * Blank rows are dropped rather than rejected — an empty third slot is just an
   * unused slot, and erroring on it would punish the operator for the UI showing
   * one more input than they needed.
   */
  async function sendButtons() {
    const body = text.trim();
    const labels = buttonLabels.map((l) => l.trim()).filter(Boolean);
    if (sendingButtons) return;
    if (!body) {
      setError('Type the message first, then add its buttons.');
      return;
    }
    if (!labels.length) {
      setError('Add at least one button, or send it as a normal message.');
      return;
    }
    // A button message is capped well below a plain one, so say which limit was
    // hit — the server would otherwise reject this as a malformed payload.
    if (body.length > MAX_BUTTON_BODY_CHARS) {
      setError(
        `A message with buttons can be up to ${MAX_BUTTON_BODY_CHARS} characters (this one is ${body.length}). ` +
          'Shorten it, or send it without buttons.',
      );
      return;
    }
    // Checked here as well as on the server so the operator finds out before the
    // round trip — WhatsApp rejects the whole template over a duplicate label.
    if (new Set(labels.map((l) => l.toLowerCase())).size !== labels.length) {
      setError('Each button needs different text.');
      return;
    }

    setSendingButtons(true);
    setError(null);
    try {
      const { message } = await api<{ message: ChatMessage }>('/api/messages/buttons', {
        method: 'POST',
        body: { conversationId, body, buttons: labels, clientId: newClientId() },
      });
      onSent(message);
      setText('');
      resetHeight();
      setButtonLabels(['']);
      setShowButtons(false);
      onCancelReply();
    } catch (err) {
      handleApiError(err, 'Could not send the buttons. Please try again.');
    } finally {
      setSendingButtons(false);
    }
  }

  function setLabel(i: number, value: string) {
    setButtonLabels((prev) => prev.map((l, idx) => (idx === i ? value : l)));
  }
  function removeLabel(i: number) {
    // Never drop to zero rows: an empty composer with no input looks broken.
    setButtonLabels((prev) => (prev.length === 1 ? [''] : prev.filter((_, idx) => idx !== i)));
  }

  function openButtons() {
    if (!text.trim()) {
      setError('Type a message first, then add buttons to it.');
      return;
    }
    setError(null);
    // Both popovers occupy the same slot above the input bar, so they take turns.
    setShowSchedule(false);
    setShowButtons((v) => !v);
  }

  function openScheduler() {
    if (!text.trim() && !staged) {
      setError('Type a message first, then schedule it.');
      return;
    }
    setError(null);
    setCustomWhen(toLocalInput(nextTimeAt(8, 0)));
    setShowButtons(false);
    setShowSchedule((s) => !s);
  }

  /**
   * Wrap the selection in a WhatsApp formatting marker (*bold*, _italic_, ...).
   * If the selection is already wrapped, the markers are removed instead.
   * With no selection, the markers are inserted and the caret placed between them.
   */
  function toggleFormat(marker: string) {
    const ta = taRef.current;
    if (!ta) return;
    setFormatted(true);
    const start = ta.selectionStart ?? text.length;
    const end = ta.selectionEnd ?? start;
    const m = marker.length;
    let next: string;
    let selStart: number;
    let selEnd: number;
    const selected = text.slice(start, end);
    if (
      start >= m &&
      text.slice(start - m, start) === marker &&
      text.slice(end, end + m) === marker
    ) {
      // Markers sit just outside the selection: remove them.
      next = text.slice(0, start - m) + selected + text.slice(end + m);
      selStart = start - m;
      selEnd = end - m;
    } else if (selected.length >= 2 * m && selected.startsWith(marker) && selected.endsWith(marker)) {
      // Markers are part of the selection: remove them.
      next = text.slice(0, start) + selected.slice(m, -m) + text.slice(end);
      selStart = start;
      selEnd = end - 2 * m;
    } else {
      // WhatsApp ignores markers next to spaces ("* bold *"), so keep spaces outside.
      const lead = selected.length - selected.trimStart().length;
      const trail = selected.length - selected.trimEnd().length;
      const core = selected.trim();
      const a = start + lead;
      const b = end - trail;
      next = core
        ? text.slice(0, a) + marker + core + marker + text.slice(b)
        : text.slice(0, start) + marker + marker + text.slice(end);
      selStart = (core ? a : start) + m;
      selEnd = core ? b + m : selStart;
    }
    onChangeText(next);
    requestAnimationFrame(() => {
      ta.focus();
      ta.setSelectionRange(selStart, selEnd);
    });
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    // Saved-reply picker navigation.
    if (slash) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const n = slash.matches.length;
        setSlashIdx((i) => (i + (e.key === 'ArrowDown' ? 1 : n - 1)) % n);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        const pick = slash.matches[slashIdx] ?? slash.matches[0];
        if (pick) applySaved(pick.body);
        return;
      }
    }
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      const key = e.key.toLowerCase();
      const marker =
        !e.shiftKey && key === 'b' ? '*'
        : !e.shiftKey && key === 'i' ? '_'
        : e.shiftKey && key === 'x' ? '~'
        : e.shiftKey && key === 'm' ? '```'
        : null;
      if (marker) {
        e.preventDefault();
        toggleFormat(marker);
        return;
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void send();
    }
  }

  if (!windowOpen) {
    return (
      <div className="border-t border-black/10 bg-[#f0f2f5] px-4 py-3 text-center text-sm text-ink-muted">
        <div>
          The 24-hour window is closed. You can only reply with an approved template message.
        </div>
        <button
          type="button"
          onClick={() => setShowTemplates(true)}
          className="mt-2 rounded-full bg-brand-primary px-5 py-2 text-sm font-medium text-white
                     transition hover:opacity-90"
        >
          Send template
        </button>
        {showTemplates && (
          <TemplateModal
            conversationId={conversationId}
            onClose={() => setShowTemplates(false)}
            onSent={onSent}
          />
        )}
      </div>
    );
  }

  const canSend = !sending && (Boolean(staged) || text.trim().length > 0);

  return (
    <form ref={formRef} data-note-anchor="message-input" onSubmit={send} className="relative bg-[#f0f2f5] px-4 py-3">
      {dragging && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-brand-primary/10">
          <div className="rounded-2xl border-2 border-dashed border-brand-primary bg-white/95 px-8 py-6 text-center shadow-lg">
            <div className="text-base font-semibold text-brand-primary">Drop the file to attach it</div>
            <div className="mt-1 text-xs text-ink-muted">Photo, video, audio, PDF or Office document</div>
          </div>
        </div>
      )}
      {error && <div className="mb-2 text-center text-sm text-red-600">{error}</div>}

      {/* Schedule-send popover */}
      {showSchedule && (
        <div className="absolute bottom-full left-4 right-4 z-20 mb-2 flex justify-center">
          <div className="w-full max-w-sm rounded-xl border border-gray-200 bg-white p-3 shadow-lg">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-sm font-semibold text-ink">Schedule message</span>
              <button
                type="button"
                onClick={() => setShowSchedule(false)}
                className="rounded-full px-2 text-lg leading-none text-ink-muted hover:text-red-600"
                title="Close"
              >
                ×
              </button>
            </div>
            <div className="mb-2 grid grid-cols-1 gap-1.5">
              {[
                { label: 'In 1 hour', date: new Date(Date.now() + 60 * 60 * 1000) },
                { label: 'In 3 hours', date: new Date(Date.now() + 3 * 60 * 60 * 1000) },
                { label: 'Morning', date: nextTimeAt(8, 0) },
              ].map((p) => (
                <button
                  key={p.label}
                  type="button"
                  disabled={scheduling}
                  onClick={() => void schedule(p.date)}
                  className="flex items-center justify-between rounded-lg border border-gray-200 px-3 py-2 text-left text-sm hover:border-brand-primary hover:bg-brand-action/5 disabled:opacity-50"
                >
                  <span className="font-medium text-ink">{p.label}</span>
                  <span className="text-xs text-ink-muted">{formatWhen(p.date)}</span>
                </button>
              ))}
            </div>
            <label className="mb-1 block text-xs font-medium text-ink-muted">Or pick a time</label>
            <div className="flex items-center gap-2">
              <input
                type="datetime-local"
                value={customWhen}
                min={toLocalInput(new Date(Date.now() + 60 * 1000))}
                onChange={(e) => setCustomWhen(e.target.value)}
                className="flex-1 rounded-lg border border-gray-300 px-2 py-1.5 text-sm focus:border-brand-primary focus:outline-none"
              />
              <button
                type="button"
                disabled={scheduling || !customWhen}
                onClick={() => customWhen && void schedule(new Date(customWhen))}
                className="shrink-0 rounded-lg bg-brand-primary px-3 py-1.5 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50"
              >
                {scheduling ? '…' : 'Schedule'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Quick-reply composer. The message body is whatever is in the textarea;
          this only collects the chip labels that ride along with it. */}
      {showButtons && (
        <div className="absolute bottom-full left-4 right-4 z-20 mb-2 flex justify-center">
          <div className="w-full max-w-sm rounded-xl border border-gray-200 bg-white p-3 shadow-lg">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-sm font-semibold text-ink">Quick-reply buttons</span>
              <button
                type="button"
                onClick={() => setShowButtons(false)}
                className="rounded-full px-2 text-lg leading-none text-ink-muted hover:text-red-600"
                title="Close"
              >
                ×
              </button>
            </div>

            <div className="mb-2 rounded-lg bg-black/5 px-2.5 py-2">
              <div className="mb-0.5 text-[11px] font-medium text-ink-muted">Message</div>
              <div className="line-clamp-3 whitespace-pre-wrap break-words text-sm text-ink">
                {text.trim() || '—'}
              </div>
            </div>

            <div className="mb-2 space-y-1.5">
              {buttonLabels.map((label, i) => (
                <div key={i} className="flex items-center gap-2">
                  <input
                    value={label}
                    onChange={(e) => setLabel(i, e.target.value.slice(0, MAX_BUTTON_CHARS))}
                    placeholder={`Button ${i + 1}`}
                    maxLength={MAX_BUTTON_CHARS}
                    className="flex-1 rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-sm
                               text-ink placeholder:text-ink-muted focus:border-brand-primary focus:outline-none"
                  />
                  <span className="w-8 shrink-0 text-right text-[11px] tabular-nums text-ink-muted">
                    {label.length}/{MAX_BUTTON_CHARS}
                  </span>
                  <button
                    type="button"
                    onClick={() => removeLabel(i)}
                    className="shrink-0 rounded-full px-1.5 text-lg leading-none text-ink-muted hover:text-red-600"
                    title="Remove this button"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>

            {buttonLabels.length < MAX_BUTTONS && (
              <button
                type="button"
                onClick={() => setButtonLabels((prev) => [...prev, ''])}
                className="mb-2 text-xs font-medium text-brand-link hover:text-brand-primary"
              >
                + Add button
              </button>
            )}

            {/* The 3-button ceiling is the approval boundary, so it is stated
                rather than left as an unexplained disabled "Add button". */}
            <p className="mb-2 text-[11px] leading-snug text-ink-muted">
              Up to {MAX_BUTTONS} buttons. Sends right away with no Meta approval, because the
              24-hour window is open. Tapping one sends its text back to you as a normal reply.
            </p>

            <button
              type="button"
              disabled={sendingButtons || !text.trim() || !buttonLabels.some((l) => l.trim())}
              onClick={() => void sendButtons()}
              className="w-full rounded-lg bg-brand-primary px-3 py-2 text-sm font-medium text-white
                         transition hover:opacity-90 disabled:opacity-50"
            >
              {sendingButtons ? 'Sending…' : 'Send with buttons'}
            </button>
          </div>
        </div>
      )}

      {/* Saved replies ("/" shortcut) */}
      {slash && (
        <div className="absolute bottom-full left-4 right-4 z-20 mb-2 flex justify-center">
          <div className="scroll-thin max-h-64 w-full max-w-lg overflow-y-auto rounded-xl border border-gray-200 bg-white py-1 shadow-lg">
            <div className="px-3 py-1 text-[11px] font-medium text-ink-muted">Saved replies · ↑↓ to choose, Enter to insert</div>
            {slash.matches.map((r, i) => (
              <button
                key={r.id}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  applySaved(r.body);
                }}
                onMouseEnter={() => setSlashIdx(i)}
                className={'block w-full px-3 py-1.5 text-left ' + (i === slashIdx ? 'bg-brand-action/10' : 'hover:bg-black/5')}
              >
                <span className="text-sm font-medium text-brand-primary">/{r.shortcut}</span>
                <span className="ml-2 line-clamp-1 text-xs text-ink-muted">{r.body}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Emoji picker: emoji go into the text; a sticker is sent at once. */}
      {showEmoji && (
        <EmojiPicker
          onEmoji={insertEmoji}
          onClose={() => setShowEmoji(false)}
          onSticker={(e) => void sendSticker(e)}
          stickersDisabled={
            !windowOpen
              ? 'The 24h window is closed — stickers can only be sent inside it.'
              : staged
                ? 'Send or remove the attached file first.'
                : sending
                  ? 'Sending…'
                  : null
          }
        />
      )}

      {/* Replying-to bar */}
      {replyingTo && (
        <div className="mb-2 flex items-center gap-2 rounded-lg border-l-4 border-brand-link bg-brand-action/10 px-3 py-2">
          <div className="min-w-0 flex-1">
            <div className="text-xs font-medium text-brand-primary">
              Replying to {replyingTo.direction === 'outbound' ? 'yourself' : 'them'}
            </div>
            <div className="truncate text-sm text-ink-muted">
              {replyingTo.body ?? `[${replyingTo.type}]`}
            </div>
          </div>
          <button
            type="button"
            onClick={onCancelReply}
            className="shrink-0 rounded-full px-2 text-lg text-ink-muted hover:text-red-600"
            title="Cancel reply"
          >
            ×
          </button>
        </div>
      )}

      {/* Staged file preview */}
      {staged && (
        <div className="mb-2 flex items-center gap-3 rounded-lg border border-gray-300 bg-white px-3 py-2">
          {stagedPreview ? (
            <img src={stagedPreview} alt="preview" className="h-12 w-12 rounded object-cover" />
          ) : (
            <Paperclip size={24} className="text-ink-muted" />
          )}
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium text-ink">{staged.name}</div>
            <div className="text-xs text-ink-muted">
              {staged.size >= 1024 * 1024
                ? `${(staged.size / 1024 / 1024).toFixed(1)} MB`
                : `${(staged.size / 1024).toFixed(0)} KB`}
              {' · '}
              {staged.type.startsWith('video/') && staged.size > 15.3 * 1024 * 1024
                ? (sending ? 'optimizing & sending…' : 'will be optimized on send')
                : sending
                  ? 'sending…'
                  : 'ready to send'}
            </div>
          </div>
          <button
            type="button"
            onClick={clearStaged}
            className="shrink-0 rounded-full px-2 text-lg text-ink-muted hover:text-red-600"
            title="Remove"
          >
            ×
          </button>
        </div>
      )}

      {/* Formatting appears only on demand: a small bar while text is highlighted,
          and the preview only after you formatted something (bar or Ctrl+B / I …). */}
      {selection && (
        <div className="absolute bottom-full left-1/2 z-30 mb-2 flex -translate-x-1/2 items-center gap-0.5 rounded-lg border border-black/10 bg-white p-1 shadow-lg">
          {(
            [
              ['*', <Bold key="b" size={16} />, 'Bold (Ctrl+B)'],
              ['_', <Italic key="i" size={16} />, 'Italic (Ctrl+I)'],
              ['~', <Strikethrough key="s" size={16} />, 'Strikethrough (Ctrl+Shift+X)'],
              ['```', <Code key="c" size={16} />, 'Monospace (Ctrl+Shift+M)'],
            ] as const
          ).map(([marker, icon, title]) => (
            <button
              key={marker}
              type="button"
              title={title}
              // mousedown keeps the textarea's selection alive.
              onMouseDown={(e) => {
                e.preventDefault();
                toggleFormat(marker);
              }}
              className="flex h-8 w-8 items-center justify-center rounded-md text-ink hover:bg-black/[0.06]"
            >
              {icon}
            </button>
          ))}
        </div>
      )}
      {formatted && /[*_~]|```/.test(text) && (
        <div className="mb-2 rounded-lg bg-white/70 px-3 py-1.5 text-sm text-ink">
          <div className="mb-0.5 text-[10px] uppercase tracking-wide text-ink-muted">Preview</div>
          <div className="max-h-24 overflow-y-auto whitespace-pre-wrap break-words">
            <RichText text={text} />
          </div>
        </div>
      )}

      <div className="flex items-end gap-2">
        <input
          ref={fileRef}
          type="file"
          className="hidden"
          accept="image/*,video/*,audio/*,application/pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx"
          onChange={onPickFile}
        />

        {/* Pill containing send (far left) + attach + textarea */}
        <div className="flex flex-1 items-end gap-2 rounded-3xl border border-gray-300 bg-white px-3 py-2 shadow-sm focus-within:border-brand-primary focus-within:ring-1 focus-within:ring-brand-primary">
          {/* Send — teal-green icon only (no circle), far left, mirrored */}
          <button
            type="submit"
            disabled={!canSend}
            title="Send"
            className="shrink-0 leading-none text-brand-link transition hover:text-brand-primary disabled:opacity-40"
          >
            {sending ? (
              <span className="text-sm">…</span>
            ) : (
              <SendHorizontal size={20} strokeWidth={1.8} className="-scale-x-100" />
            )}
          </button>
          <button
            type="button"
            title="Attach a file"
            onClick={() => fileRef.current?.click()}
            disabled={sending}
            className="shrink-0 leading-none text-ink-muted hover:text-brand-primary disabled:opacity-50"
          >
            <Paperclip size={18} strokeWidth={1.8} />
          </button>
          {/* Schedule send — text, and files too when "Schedule files" is on */}
          {(!staged || features.scheduleMedia) && (
            <button
              type="button"
              title="Schedule message"
              onClick={openScheduler}
              disabled={sending || scheduling}
              className={
                'shrink-0 leading-none transition disabled:opacity-50 ' +
                (showSchedule ? 'text-brand-primary' : 'text-ink-muted hover:text-brand-primary')
              }
            >
              <Clock3 size={18} strokeWidth={1.8} />
            </button>
          )}
          {/* Quick-reply buttons — text only, like scheduling: WhatsApp has no
              way to attach buttons to a media message. */}
          {!staged && (
            <button
              type="button"
              title="Add quick-reply buttons"
              aria-label="Add quick-reply buttons"
              aria-expanded={showButtons}
              onClick={openButtons}
              disabled={sending || sendingButtons}
              className={
                'shrink-0 leading-none transition disabled:opacity-50 ' +
                (showButtons ? 'text-brand-primary' : 'text-ink-muted hover:text-brand-primary')
              }
            >
              <ListChecks size={18} strokeWidth={1.8} />
            </button>
          )}
          {/* Emoji — next to the clock. Stays available with a file staged, so
              a caption can carry one too. */}
          <button
            type="button"
            data-emoji-ui
            title="Emoji"
            aria-label="Insert emoji"
            aria-expanded={showEmoji}
            onClick={() => setShowEmoji((s) => !s)}
            disabled={sending}
            className={
              'shrink-0 leading-none transition disabled:opacity-50 ' +
              (showEmoji ? 'text-brand-primary' : 'text-ink-muted hover:text-brand-primary')
            }
          >
            <Smile size={18} strokeWidth={1.8} />
          </button>
          {/* Templates — also reachable while the window is open, so a stock
              greeting doesn't have to be retyped just because the chat is live. */}
          <button
            type="button"
            title="Send a template"
            aria-label="Send a template"
            onClick={() => setShowTemplates(true)}
            disabled={sending}
            className="shrink-0 leading-none text-ink-muted transition hover:text-brand-primary disabled:opacity-50"
          >
            <FileText size={18} strokeWidth={1.8} />
          </button>
          {features.aiAgent && !staged && (
            <button
              type="button"
              title="✨ Let the AI write a reply (you review it before sending)"
              aria-label="AI draft"
              onClick={() => void aiDraft()}
              disabled={sending || drafting}
              className={
                'shrink-0 leading-none transition disabled:opacity-50 ' +
                (drafting ? 'animate-pulse text-amber-500' : 'text-ink-muted hover:text-amber-600')
              }
            >
              <Sparkles size={18} strokeWidth={1.8} />
            </button>
          )}
          <textarea
            ref={taRef}
            value={text}
            onChange={(e) => onChangeText(e.target.value)}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            onSelect={(e) => {
              const t = e.currentTarget;
              setSelection(t.selectionEnd > t.selectionStart);
            }}
            onBlur={() => setSelection(false)}
            rows={1}
            placeholder={staged ? 'Add a caption (optional)' : features.savedReplies && savedReplies.length ? 'Type a message — “/” for saved replies' : 'Type a message'}
            title="Ctrl+B bold · Ctrl+I italic · Ctrl+Shift+X strikethrough · Ctrl+Shift+M monospace"
            className="max-h-40 flex-1 resize-none bg-transparent text-sm leading-6 focus:outline-none"
          />
        </div>
      </div>

      {showTemplates && (
        <TemplateModal
          conversationId={conversationId}
          onClose={() => setShowTemplates(false)}
          onSent={onSent}
        />
      )}
    </form>
  );
}
