/**
 * Emoji + sticker picker for the input bar.
 *
 * Emoji are inserted into the text. Stickers are sent at once as their own
 * message: each is drawn onto a 512×512 transparent canvas and exported as a
 * WebP image — the format WhatsApp uses for stickers — then sent through the
 * normal file upload.
 */
import { useMemo, useState } from 'react';
import { Apple, Car, Clock3, Dog, Hand, Heart, Lightbulb, PartyPopper, Smile, Sticker, X } from 'lucide-react';

type Tab = 'recent' | 'faces' | 'hands' | 'hearts' | 'nature' | 'food' | 'activity' | 'travel' | 'objects' | 'stickers';

const CATEGORIES: Array<{ key: Exclude<Tab, 'recent' | 'stickers'>; label: string; emoji: string }> = [
  {
    key: 'faces',
    label: 'Smileys',
    emoji:
      '😀 😃 😄 😁 😆 😅 🤣 😂 🙂 🙃 🫠 😉 😊 😇 🥰 😍 🤩 😋 😛 😜 🤪 😝 🤑 🤗 🤭 🫢 🫣 🤫 🤔 🫡 🤐 🤨 😐 😑 😶 🫥 😏 😒 🙄 😬 😮‍💨 🤥 😌 😔 😪 🤤 😴 😷 🤒 🤕 🤢 🤧 🥵 🥶 🥴 😵 🤯 🤠 🥳 🥸 😎 🤓 🧐 😕 🫤 😟 🙁 ☹️ 😮 😯 😲 😳 🥺 🥹 😦 😧 😨 😰 😥 😢 😭 😱 😖 😣 😞 😓 😩 😫 🥱 😤 😡 😠',
  },
  {
    key: 'hands',
    label: 'Hands & people',
    emoji:
      '👋 🤚 🖐️ ✋ 🖖 🫱 🫲 🫳 🫴 👌 🤌 🤏 ✌️ 🤞 🫰 🤟 🤘 🤙 👈 👉 👆 👇 ☝️ 🫵 👍 👎 ✊ 👊 🤛 🤜 👏 🙌 🫶 👐 🤲 🤝 🙏 ✍️ 💪 🦾 👀 👁️ 🧠 🗣️ 👤 👥 👶 🧒 👦 🧑 👨 👴 👮 👷 💂 🕵️ 👨‍⚕️ 👨‍🎓 👨‍🏫 👨‍⚖️ 👨‍🌾 👨‍🍳 👨‍🔧 👨‍🏭 👨‍💼 👨‍🔬 👨‍💻 👨‍🎨 👨‍✈️ 👨‍🚀 👨‍🚒 🤷‍♂️ 🤦‍♂️ 🙋‍♂️ 🙆‍♂️ 🙅‍♂️ 💁‍♂️ 🚶 🏃',
  },
  {
    key: 'hearts',
    label: 'Hearts & symbols',
    emoji:
      '❤️ 🧡 💛 💚 💙 🩵 💜 🤎 🖤 🩶 🤍 💔 ❣️ 💕 💞 💓 💗 💖 💘 💝 💟 ✨ ⭐ 🌟 💫 🔥 💥 💯 ✅ ☑️ ✔️ ❌ ❎ ➕ ➖ ✖️ ➗ ❓ ❔ ❗ ❕ ‼️ ⁉️ ⚠️ 🚫 ⛔ 🔴 🟠 🟡 🟢 🔵 🟣 ⚫ ⚪ 🟤 🔺 🔻 🔸 🔹 ▶️ ⏸️ ⏹️ ⏺️ ⏩ ⏪ 🔄 🔁 🔀 ↩️ ↪️ ⬆️ ⬇️ ⬅️ ➡️ 🆗 🆕 🆓 🆒 🔝 🔜 ℹ️ 💲 💱 ™️ ©️ ®️ 🔔 🔕 📢 📣 💬 💭 🗯️',
  },
  {
    key: 'nature',
    label: 'Animals & nature',
    emoji:
      '🐶 🐱 🐭 🐹 🐰 🦊 🐻 🐼 🐨 🐯 🦁 🐮 🐸 🐵 🐔 🐧 🐦 🐤 🦆 🦅 🦉 🐴 🦄 🐝 🦋 🐌 🐞 🐢 🐍 🐙 🦀 🐠 🐟 🐬 🐳 🦈 🐊 🦓 🦒 🐘 🦛 🐪 🐫 🦘 🐑 🐐 🦌 🐕 🐈 🕊️ 🐾 🌵 🎄 🌲 🌳 🌴 🌱 🌿 ☘️ 🍀 🍃 🍂 🍁 🍄 🌾 💐 🌷 🌹 🥀 🌺 🌸 🌼 🌻 🌞 🌝 🌛 🌙 🌎 🪐 ⭐ ☀️ 🌤️ ⛅ 🌥️ ☁️ 🌦️ 🌧️ ⛈️ 🌩️ ❄️ ☃️ ⛄ 🌬️ 💨 🌈 ☔ 💧 🌊',
  },
  {
    key: 'food',
    label: 'Food & drink',
    emoji:
      '🍏 🍎 🍐 🍊 🍋 🍌 🍉 🍇 🍓 🫐 🍈 🍒 🍑 🥭 🍍 🥥 🥝 🍅 🍆 🥑 🥦 🥬 🥒 🌶️ 🫑 🌽 🥕 🧄 🧅 🥔 🍠 🥐 🥯 🍞 🥖 🥨 🧀 🥚 🍳 🧈 🥞 🧇 🍗 🍖 🌭 🍔 🍟 🍕 🫓 🥪 🥙 🧆 🌮 🌯 🥗 🥘 🍝 🍜 🍲 🍛 🍣 🍱 🥟 🍚 🍙 🍘 🍥 🥠 🍢 🍡 🍧 🍨 🍦 🥧 🧁 🍰 🎂 🍮 🍭 🍬 🍫 🍿 🍩 🍪 🌰 🥜 🍯 🥛 ☕ 🫖 🍵 🧃 🥤 🧋 🧊 🥄 🍴 🍽️',
  },
  {
    key: 'activity',
    label: 'Celebrations & activities',
    emoji:
      '🎉 🎊 🎈 🎁 🎀 🎂 🕯️ 🪔 🎆 🎇 🧨 ✨ 🏆 🥇 🥈 🥉 🏅 🎖️ 🎗️ 🎟️ 🎫 🎯 🧩 🎲 ♟️ 🪁 🎨 🧵 🧶 🎼 🎵 🎶 🎹 🥁 🎺 🎻 🪕 ⚽ 🏀 🏐 🎾 🏓 🏸 🥅 ⛳ 🚴 🏊 🧗 🏋️ 🤸 ⛸️ 🛷 🎿 🛹 🛼 🪀',
  },
  {
    key: 'travel',
    label: 'Travel & places',
    emoji:
      '🚗 🚕 🚙 🚌 🚎 🏎️ 🚓 🚑 🚒 🚐 🛻 🚚 🚛 🚜 🛵 🏍️ 🚲 🛴 🚨 🚔 🚍 🚘 🚖 🚡 🚠 🚟 🚃 🚋 🚞 🚝 🚄 🚅 🚈 🚂 🚆 🚇 🚊 🚉 ✈️ 🛫 🛬 🛩️ 💺 🚁 🚀 🛸 ⛵ 🚤 🛥️ 🛳️ ⛴️ 🚢 ⚓ ⛽ 🚧 🚦 🚥 🗺️ 🧭 🏔️ ⛰️ 🏕️ 🏖️ 🏜️ 🏝️ 🏞️ 🏟️ 🏛️ 🏗️ 🏘️ 🏠 🏡 🏢 🏣 🏤 🏥 🏦 🏨 🏪 🏫 🏬 🏭 🏰 🗼 🌉 🌁 🌃 🌄 🌅 🌆 🌇 🎡 🎢 ⛲',
  },
  {
    key: 'objects',
    label: 'Objects',
    emoji:
      '📱 📲 💻 ⌨️ 🖥️ 🖨️ 🖱️ 💽 💾 💿 📀 📷 📸 📹 🎥 📞 ☎️ 📟 📠 📺 📻 🎙️ ⏰ ⏱️ ⏲️ 🕰️ ⌛ ⏳ 📡 🔋 🔌 💡 🔦 🧯 🛢️ 💸 💵 💳 🪙 💰 🧾 💎 ⚖️ 🧰 🔧 🔨 ⚒️ 🛠️ 🔩 ⚙️ 🧱 🔗 🧲 🔫 🧪 🌡️ 🧹 🧺 🧻 🧼 🪥 🧽 🪣 🛒 🛍️ 🔑 🗝️ 🚪 🪑 🛋️ 🛏️ 🧸 🖼️ 🪞 🪟 📦 📫 📮 📬 ✉️ 📩 📨 📧 📝 ✏️ ✒️ 🖊️ 🖋️ 🖍️ 📁 📂 🗂️ 📅 📆 🗓️ 📇 📈 📉 📊 📋 📌 📍 📎 🖇️ 📏 📐 ✂️ 🗃️ 🗄️ 🗑️ 🔒 🔓 🔏 🔐 📒 📔 📕 📗 📘 📙 📚 📖 🔖 🏷️ 🧷 🔍 🔎',
  },
];

/** Big pictures sent as a sticker. Drawn from emoji, so they need no image files. */
const STICKERS =
  '👍 🙏 👏 🎉 ❤️ 😂 😍 🥰 😊 😎 🤩 🥳 😮 😢 😭 🤔 🤗 😴 🙌 💪 👌 ✌️ 🫶 🤝 🔥 💯 ✅ ⭐ 🌹 💐 🎁 🎂 ☕ 🍰 ⏰ 📦 🚚 📞 👋 🙈'.split(' ');

const TABS: Array<{ key: Tab; label: string; Icon: typeof Smile }> = [
  { key: 'recent', label: 'Recently used', Icon: Clock3 },
  { key: 'faces', label: 'Smileys', Icon: Smile },
  { key: 'hands', label: 'Hands & people', Icon: Hand },
  { key: 'hearts', label: 'Hearts & symbols', Icon: Heart },
  { key: 'nature', label: 'Animals & nature', Icon: Dog },
  { key: 'food', label: 'Food & drink', Icon: Apple },
  { key: 'activity', label: 'Celebrations & activities', Icon: PartyPopper },
  { key: 'travel', label: 'Travel & places', Icon: Car },
  { key: 'objects', label: 'Objects', Icon: Lightbulb },
  { key: 'stickers', label: 'Stickers', Icon: Sticker },
];

const RECENT_KEY = 'wweb.recentEmoji';

function readRecent(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 32) : [];
  } catch {
    return [];
  }
}

function remember(e: string) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify([e, ...readRecent().filter((x) => x !== e)].slice(0, 32)));
  } catch {
    /* private mode — just not remembered */
  }
}

/** Draw an emoji as a 512×512 WebP sticker (transparent background). */
export async function emojiSticker(emoji: string): Promise<File> {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not draw the sticker.');
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `${Math.round(size * 0.78)}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
  ctx.fillText(emoji, size / 2, size / 2 + size * 0.04);
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/webp', 0.9));
  if (!blob || blob.type !== 'image/webp') throw new Error('This browser cannot make stickers (WebP). Try Chrome or Edge.');
  return new File([blob], 'sticker.webp', { type: 'image/webp' });
}

export function EmojiPicker({
  onEmoji,
  onSticker,
  onClose,
  stickersDisabled,
}: {
  onEmoji: (e: string) => void;
  /** Send this sticker now. */
  onSticker?: (emoji: string) => void;
  onClose: () => void;
  /** e.g. a file is already staged, or the 24h window is closed. */
  stickersDisabled?: string | null;
}) {
  const [recent, setRecent] = useState<string[]>(readRecent);
  const [tab, setTab] = useState<Tab>(() => (readRecent().length ? 'recent' : 'faces'));
  const list = useMemo(() => {
    if (tab === 'recent') return recent;
    if (tab === 'stickers') return STICKERS;
    return CATEGORIES.find((c) => c.key === tab)!.emoji.split(' ');
  }, [tab, recent]);
  const title = TABS.find((t) => t.key === tab)!.label;

  function pick(e: string) {
    remember(e);
    setRecent(readRecent());
    onEmoji(e);
  }

  return (
    <div
      data-emoji-ui
      className="absolute bottom-full left-4 z-20 mb-2 flex w-[22rem] flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-xl"
    >
      {/* Category tabs */}
      <div className="flex items-center gap-0.5 border-b border-black/[0.06] px-1.5 pt-1.5">
        {TABS.filter((t) => t.key !== 'stickers' || onSticker).map(({ key, label, Icon }) => (
          <button
            key={key}
            type="button"
            title={label}
            aria-label={label}
            onClick={() => setTab(key)}
            className={
              'flex h-8 flex-1 items-center justify-center border-b-2 transition ' +
              (tab === key ? 'border-brand-link text-brand-link' : 'border-transparent text-ink-muted hover:text-ink')
            }
          >
            <Icon size={16} strokeWidth={1.8} />
          </button>
        ))}
        <button type="button" onClick={onClose} title="Close" aria-label="Close" className="ml-0.5 flex h-8 w-7 items-center justify-center text-ink-muted hover:text-ink">
          <X size={15} />
        </button>
      </div>

      <div className="px-3 pb-1 pt-2 text-[0.6875rem] font-medium uppercase tracking-wide text-ink-muted">{title}</div>

      {tab === 'stickers' ? (
        <>
          {stickersDisabled && <div className="mx-3 mb-1 rounded-lg bg-amber-50 px-2 py-1.5 text-[0.6875rem] text-amber-900">{stickersDisabled}</div>}
          <div className="grid h-64 grid-cols-5 content-start gap-1 overflow-y-auto px-2 pb-2">
            {list.map((e) => (
              <button
                key={e}
                type="button"
                disabled={Boolean(stickersDisabled)}
                onClick={() => onSticker?.(e)}
                title="Send as a sticker"
                className="flex aspect-square items-center justify-center rounded-xl text-[2.5rem] leading-none transition hover:scale-110 hover:bg-black/[0.04] disabled:pointer-events-none disabled:opacity-40"
              >
                {e}
              </button>
            ))}
          </div>
        </>
      ) : (
        <div className="grid h-64 grid-cols-9 content-start gap-0.5 overflow-y-auto px-2 pb-2">
          {list.length === 0 && <div className="col-span-9 py-8 text-center text-xs text-ink-muted">Emoji you use will show here.</div>}
          {list.map((e, i) => (
            <button
              key={`${e}-${i}`}
              type="button"
              onClick={() => pick(e)}
              title={e}
              className="flex aspect-square items-center justify-center rounded-lg text-[1.375rem] leading-none transition hover:bg-black/[0.06]"
            >
              {e}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
