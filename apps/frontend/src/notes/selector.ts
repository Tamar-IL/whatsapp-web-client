/**
 * Stable element selectors for Notes.
 *
 * Built from anchors that survive re-renders and deploys — a hand-written id,
 * data-* attributes, aria-label / role / name / title / placeholder / alt —
 * never from framework-generated ids (React useId ":r1:", Radix, MUI, …) or
 * hashed class names. When nothing stable is on the element itself, the path
 * climbs to the nearest anchored ancestor and uses :nth-of-type below it.
 * The element's visible text is kept separately (textHint) to pick the right
 * element when the selector matches more than one.
 *
 * Reading back: a stored selector is untrusted text. It is ONLY passed to
 * querySelectorAll inside try/catch (see findElement) — never put into HTML,
 * never evaluated.
 */

const GENERATED_ID =
  /^(:r|«r|radix-|headlessui-|mui-|react-select-|react-aria|rc[-_]|ember\d|ext-gen|yui_|__next|downshift-|id-\d|_?[0-9a-f]{8}-[0-9a-f]{4}-)/i;

/** Attributes worth anchoring on, best first. */
const STABLE_ATTRS = [
  'data-testid',
  'data-test',
  'data-cy',
  'data-qa',
  'data-note-anchor',
  'data-id',
  'data-name',
  'aria-label',
  'name',
  'title',
  'placeholder',
  'alt',
  'role',
  'type',
];

/** data-* that describe UI state, not identity — never anchors. */
const STATE_ATTRS = new Set(['data-open', 'data-state', 'data-active', 'data-selected', 'data-focus', 'data-hover', 'data-headlessui-state']);

function isStableId(id: string): boolean {
  return Boolean(id) && !/^\d+$/.test(id) && !GENERATED_ID.test(id) && id.length <= 80;
}

function esc(v: string): string {
  return typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(v) : v.replace(/["\\]/g, '\\$&');
}

function attrSel(name: string, value: string): string {
  return `[${name}="${value.replace(/["\\]/g, '\\$&')}"]`;
}

function count(sel: string, root: ParentNode = document): number {
  try {
    return root.querySelectorAll(sel).length;
  } catch {
    return Infinity;
  }
}

/** The best stable selector for this one element, or null if it has no anchor. */
function anchorFor(el: Element): string | null {
  const tag = el.tagName.toLowerCase();
  if (el.id && isStableId(el.id)) return `#${esc(el.id)}`;
  // Single attributes, then attribute pairs, until something is unique on the page.
  const parts: string[] = [];
  for (const name of STABLE_ATTRS) {
    const v = el.getAttribute(name);
    if (!v || v.length > 120 || (name === 'type' && tag !== 'input' && tag !== 'button')) continue;
    if (name.startsWith('data-') && GENERATED_ID.test(v)) continue;
    parts.push(attrSel(name, v));
  }
  for (const a of Array.from(el.attributes)) {
    if (a.name.startsWith('data-') && !STABLE_ATTRS.includes(a.name) && !STATE_ATTRS.has(a.name) && a.value.length <= 60 && !GENERATED_ID.test(a.value)) {
      parts.push(a.value ? attrSel(a.name, a.value) : `[${a.name}]`);
    }
  }
  for (const p of parts) if (count(tag + p) === 1) return tag + p;
  for (let i = 0; i < parts.length; i++)
    for (let j = i + 1; j < parts.length; j++) if (count(tag + parts[i] + parts[j]) === 1) return tag + parts[i] + parts[j];
  return null;
}

/** Unique-among-siblings step: tag + its anchors, or tag:nth-of-type(n). */
function stepFor(el: Element): string {
  const tag = el.tagName.toLowerCase();
  const parent = el.parentElement;
  if (!parent) return tag;
  const same = Array.from(parent.children).filter((c) => c.tagName === el.tagName);
  if (same.length === 1) return tag;
  for (const name of STABLE_ATTRS) {
    const v = el.getAttribute(name);
    if (v && v.length <= 120) {
      const s = tag + attrSel(name, v);
      if (same.filter((c) => c.matches(s)).length === 1) return s;
    }
  }
  return `${tag}:nth-of-type(${same.indexOf(el) + 1})`;
}

export function buildSelector(target: Element): string {
  const own = anchorFor(target);
  if (own) return own;
  const steps: string[] = [];
  let el: Element | null = target;
  for (let depth = 0; el && el !== document.body && depth < 12; depth++) {
    const anchor = depth > 0 ? anchorFor(el) : null;
    if (anchor) {
      steps.unshift(anchor);
      break;
    }
    steps.unshift(stepFor(el));
    const sel = steps.join(' > ');
    if (count(sel) === 1) return sel;
    el = el.parentElement;
  }
  return steps.join(' > ');
}

/** Visible text of an element, squashed to one short line. */
export function visibleText(el: Element): string {
  const t = (el as HTMLElement).innerText ?? el.textContent ?? '';
  return t.replace(/\s+/g, ' ').trim().slice(0, 80);
}

const ROLE_NAMES: Record<string, string> = {
  a: 'link',
  button: 'button',
  input: 'field',
  textarea: 'text box',
  select: 'dropdown',
  img: 'image',
  h1: 'heading',
  h2: 'heading',
  h3: 'heading',
  h4: 'heading',
  li: 'list item',
  header: 'header',
  nav: 'navigation',
  aside: 'side panel',
  main: 'main area',
  form: 'form',
  label: 'label',
  svg: 'icon',
};

/** Short readable label, e.g.  button "Save"  /  field "Search…"  /  section "Chats". */
export function describe(el: Element): string {
  const tag = el.tagName.toLowerCase();
  const kind = el.getAttribute('role') || ROLE_NAMES[tag] || (tag === 'div' || tag === 'span' ? 'element' : tag);
  const name =
    el.getAttribute('aria-label') ||
    visibleText(el) ||
    el.getAttribute('placeholder') ||
    el.getAttribute('title') ||
    el.getAttribute('alt') ||
    (el as HTMLInputElement).value ||
    '';
  const short = name.length > 40 ? `${name.slice(0, 40)}…` : name;
  return short ? `${kind} "${short}"` : kind;
}

/**
 * Find a stored note's element on the current page.
 * The selector is untrusted: only querySelectorAll, only inside try/catch.
 */
export function findElement(selector: string | null, textHint: string | null): Element | null {
  if (!selector) return null;
  let list: Element[];
  try {
    list = Array.from(document.querySelectorAll(selector));
  } catch {
    return null;
  }
  list = list.filter((e) => !e.closest('[data-notes-ui]'));
  if (list.length <= 1 || !textHint) return list[0] ?? null;
  return list.find((e) => visibleText(e) === textHint) ?? list.find((e) => visibleText(e).includes(textHint)) ?? list[0] ?? null;
}
