/*
 * The page a widget runs as, and the few words it and the conversation say to
 * each other. The page is untrusted and may send anything, so what it says is
 * read by `saidByWidget`, and what may come of it is `Widget`'s to decide.
 */
import { SAID_PATH } from '@shared/htmlPages';
import { runningDocument } from '@renderer/features/editor';
import { roleColor } from '@renderer/lib';

/** What a page takes on of Dash's look, as CSS properties of its root. */
export type WidgetLook = Readonly<Record<string, string>>;

/** The page's variables, by the role token each is. */
const VARIABLES = {
  '--ground': '--well',
  '--raised': '--raised',
  '--hover': '--hover',
  '--line': '--line',
  '--ink': '--ink',
  '--ink-2': '--ink-2',
  '--ink-3': '--ink-3',
  '--accent': '--focus',
  '--good': '--state-idle',
  '--warn': '--warn',
  '--bad': '--state-fail',
};

export function widgetLook(theme: 'dark' | 'light'): WidgetLook {
  const colours = Object.entries(VARIABLES).map(([name, token]) => [name, roleColor(token, '')]);
  return { '--scheme': theme, ...Object.fromEntries(colours) };
}

/** Sent to the page as the theme changes, so it keeps what was done in it. */
export const lookMessage = (look: WidgetLook) => ({ dash: 'look', look });

/** What was filled in in a page: each field by a name the page gives it, a box's as whether it is ticked. */
export type Fields = readonly (readonly [field: string, value: string | boolean])[];

/** Sent to a page that starts again, for what was filled in in it before. */
export const fieldsMessage = (fields: Fields) => ({ dash: 'fields', fields });

/** How long after a change the page says its fields, so typing is not told by the letter. */
const FIELDS_SETTLE_MS = 200;

/**
 * The page's side of its fields: it tells those the person changed, and fills them
 * in again when it is told them. A field goes by its kind, id and name, and by
 * which one it is where those are alike. A password stays in the page.
 */
const FIELDS_SCRIPT = `
  const changed = new Set();
  const isTick = (field) => field.type === 'checkbox' || field.type === 'radio';
  const named = () => {
    const alike = new Map();
    return [...document.querySelectorAll('input, select, textarea, [contenteditable]')]
      .filter((field) => !/^(password|file|hidden|button|submit|reset|image)$/.test(field.type))
      .map((field) => {
        const kind = [field.localName, field.type, field.id, field.getAttribute('name')].join('|');
        const nth = alike.get(kind) ?? 0;
        alike.set(kind, nth + 1);
        return [kind + '|' + nth, field];
      });
  };
  const valueOf = (field) =>
    isTick(field) ? field.checked
      : field.localName === 'select' ? JSON.stringify([...field.options].flatMap((o, i) => (o.selected ? [i] : [])))
      : 'value' in field ? field.value : field.innerText;
  const fill = (field, value) => {
    if (valueOf(field) === value) return;
    if (isTick(field)) field.checked = value;
    else if (field.localName === 'select') {
      const picked = new Set(JSON.parse(value));
      [...field.options].forEach((option, i) => (option.selected = picked.has(i)));
    } else if ('value' in field) field.value = value;
    else field.innerText = value;
    // As the person's own change would, so that the page's scripts follow.
    for (const type of ['input', 'change']) field.dispatchEvent(new Event(type, { bubbles: true }));
  };
  let telling;
  const tellFields = () => {
    clearTimeout(telling);
    telling = setTimeout(() => {
      // One radio ticked unticks another, which no event tells of.
      const groups = new Set([...changed].filter((field) => field.type === 'radio').map((field) => field.name));
      const fields = named()
        .filter(([, field]) => changed.has(field) || (field.type === 'radio' && groups.has(field.name)))
        .map(([name, field]) => [name, valueOf(field)]);
      tell({ dash: 'fields', fields });
    }, ${FIELDS_SETTLE_MS});
  };
  for (const type of ['input', 'change']) {
    addEventListener(type, ({ target }) => { changed.add(target); tellFields(); }, true);
  }
  // A button may empty a field, or take it away, with no event of the field's own.
  addEventListener('click', () => { if (changed.size) tellFields(); }, true);
  const fillAll = (fields) => {
    // Found anew for each: filling one in may bring the next.
    for (const [name, value] of fields) {
      const [, field] = named().find(([other]) => other === name) ?? [];
      if (field) fill(field, value);
    }
  };
`;

/**
 * The page's side. Its height is its root's, never the frame's: with the height
 * set by `!important`, a page that is as high as its window doesn't hold the
 * frame at the height it happens to have. Its parts stand apart unless it says otherwise: what is
 * written in a hurry has them touching. (`:where` gives way to any rule of the page's own.)
 */
const headOf = (look: WidgetLook) => `<meta charset="utf-8"><style>
:root { ${Object.entries(look)
  .map(([name, value]) => `${name}: ${value};`)
  .join(' ')} }
html, body { height: auto !important; min-height: 0 !important; }
/* No ground of its own: it stands on the conversation's, so its text has to go with that. A frame
   shows through only where its scheme is its page's (\`Widget\`'s \`scheme-*\`). */
:root { color-scheme: var(--scheme) !important; }
html, body { background: transparent !important; color: var(--ink) !important; }
:where(body) {
  margin: 0; display: flow-root; overflow-wrap: break-word;
  font: 14px/1.5 'SF Pro Text', -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif;
}
:where(*) { box-sizing: border-box; }
:where(button, input, select, textarea) { margin: 0; font: inherit; accent-color: var(--accent); }
:where(button, select, textarea, input:not([type=range], [type=checkbox], [type=radio], [type=color])) {
  color: inherit; background: var(--raised); border: 1px solid var(--line); border-radius: 6px; padding: 4px 10px;
}
:where(button):hover { background: var(--hover); }
:where(body > :not(script, style) ~ :not(script, style)) { margin-top: 16px; }
</style><script>(() => {
  let last = Promise.resolve();
  const tell = (message) => {
    // One at a time, or an earlier height could come last.
    last = last.then(() => new Promise((done) => {
      const image = new Image();
      image.onload = image.onerror = done;
      image.src = '${SAID_PATH}?said=' + encodeURIComponent(JSON.stringify(message));
    }));
  };
  window.dash = Object.freeze({ draft: (text) => tell({ dash: 'draft', text: String(text) }) });
  ${FIELDS_SCRIPT}
  const root = document.documentElement;
  addEventListener('message', ({ source, data }) => {
    if (source === parent && data?.dash === 'fields') fillAll(data.fields);
    if (source !== parent || data?.dash !== 'look') return;
    for (const [name, value] of Object.entries(data.look)) root.style.setProperty(name, value);
  });
  new ResizeObserver(() =>
    tell({ dash: 'height', height: Math.ceil(root.getBoundingClientRect().height) }),
  ).observe(root);
})();</script>`;

/** The document of a widget. Without a doctype the page would be in quirks mode, where its body fills the frame. */
export function widgetDocument(html: string, look: WidgetLook): string {
  const page = /<!doctype/i.test(html) ? html : `<!doctype html>\n${html}`;
  return runningDocument(page, undefined, headOf(look));
}

/** The name a page gives itself. */
export function widgetTitle(html: string): string {
  const [, title = ''] = /<title>([^<]{1,200})<\/title>/i.exec(html) ?? [];
  return title.replace(/\s+/g, ' ').trim() || 'Widget';
}

/** The most a page can put in the message box at once. */
const DRAFT_LIMIT = 20_000;

type Said =
  | { kind: 'height'; height: number }
  | { kind: 'draft'; text: string }
  | { kind: 'fields'; fields: Fields };

const isField = (field: unknown): field is Fields[number] =>
  Array.isArray(field) &&
  field.length === 2 &&
  typeof field[0] === 'string' &&
  (typeof field[1] === 'string' || typeof field[1] === 'boolean');

/** What a page said, or null for anything but the three things it can say. */
export function saidByWidget(said: string): Said | null {
  let data: unknown;
  try {
    data = JSON.parse(said);
  } catch {
    return null;
  }
  if (typeof data !== 'object' || data === null) return null;
  const { dash, height, text, fields } = data as Record<string, unknown>;
  if (dash === 'height' && typeof height === 'number' && height > 0)
    return { kind: 'height', height };
  if (dash === 'fields' && Array.isArray(fields) && fields.every(isField))
    return { kind: 'fields', fields };
  if (dash === 'draft' && typeof text === 'string' && text.trim()) {
    return { kind: 'draft', text: text.trim().slice(0, DRAFT_LIMIT) };
  }
  return null;
}
