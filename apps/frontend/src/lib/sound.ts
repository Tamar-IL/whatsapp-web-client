/**
 * Notification sounds, synthesised with the Web Audio API — no audio files to
 * ship or license. Each chat can have its own ringtone; chats without one use
 * the default from Settings → Notifications. Browsers allow audio only after
 * the first user interaction; by the time a message arrives the user has
 * logged in, so playback is allowed.
 */

let ctx: AudioContext | null = null;
let muted = false;

export const RINGTONES: Array<{ id: string; label: string }> = [
  { id: 'ding', label: 'Ding' },
  { id: 'chime', label: 'Chime' },
  { id: 'pop', label: 'Pop' },
  { id: 'bell', label: 'Bell' },
  { id: 'marimba', label: 'Marimba' },
  { id: 'pulse', label: 'Pulse' },
  { id: 'soft', label: 'Soft' },
  { id: 'none', label: 'Silent' },
];

function ensureCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  try {
    if (!ctx) ctx = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

function tone(c: AudioContext, freq: number, startAt: number, durMs: number, volume = 0.12, type: OscillatorType = 'sine') {
  const osc = c.createOscillator();
  const gain = c.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  osc.connect(gain);
  gain.connect(c.destination);
  const t = c.currentTime + startAt;
  gain.gain.setValueAtTime(0, t);
  gain.gain.linearRampToValueAtTime(volume, t + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + durMs / 1000);
  osc.start(t);
  osc.stop(t + durMs / 1000 + 0.02);
}

/** Play a ringtone by id (ignores the global mute — used for previews too). */
export function playRingtone(id: string): void {
  if (id === 'none') return;
  const c = ensureCtx();
  if (!c) return;
  switch (id) {
    case 'chime':
      tone(c, 1046, 0, 260, 0.1);
      tone(c, 1318, 0.12, 260, 0.09);
      tone(c, 1568, 0.24, 420, 0.08);
      break;
    case 'pop':
      tone(c, 600, 0, 70, 0.16, 'triangle');
      tone(c, 900, 0.05, 90, 0.12, 'triangle');
      break;
    case 'bell':
      tone(c, 1318, 0, 900, 0.09);
      tone(c, 2637, 0, 500, 0.03);
      break;
    case 'marimba':
      tone(c, 784, 0, 160, 0.14, 'triangle');
      tone(c, 988, 0.13, 160, 0.13, 'triangle');
      tone(c, 1175, 0.26, 260, 0.12, 'triangle');
      break;
    case 'pulse':
      tone(c, 880, 0, 90, 0.11, 'square');
      tone(c, 880, 0.16, 90, 0.11, 'square');
      break;
    case 'soft':
      tone(c, 523, 0, 380, 0.07);
      tone(c, 659, 0.18, 420, 0.06);
      break;
    case 'ding':
    default:
      // ~880Hz (A5) then ~1318Hz (E6) — a friendly "ding" without being shrill.
      tone(c, 880, 0, 180, 0.12);
      tone(c, 1318, 0.11, 220, 0.1);
  }
}

/** New inbound message: play the chat's (or the default) ringtone unless muted. */
export function playMessageDing(ringtone = 'ding'): void {
  if (muted) return;
  playRingtone(ringtone);
}

export function setNotificationMuted(value: boolean): void {
  muted = value;
  try {
    localStorage.setItem('wweb.muted', value ? '1' : '0');
  } catch {
    // ignore
  }
}

export function isNotificationMuted(): boolean {
  try {
    return localStorage.getItem('wweb.muted') === '1';
  } catch {
    return false;
  }
}

// Init from localStorage at module load.
muted = isNotificationMuted();
