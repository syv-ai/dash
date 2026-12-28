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
  const root = document.documentElement;
  addEventListener('message', ({ source, data }) => {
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

/** What a page said, or null for anything but the two things it can say. */
export function saidByWidget(
  said: string,
): { kind: 'height'; height: number } | { kind: 'draft'; text: string } | null {
  let data: unknown;
  try {
    data = JSON.parse(said);
  } catch {
    return null;
  }
  if (typeof data !== 'object' || data === null) return null;
  const { dash, height, text } = data as Record<string, unknown>;
  if (dash === 'height' && typeof height === 'number' && height > 0)
    return { kind: 'height', height };
  if (dash === 'draft' && typeof text === 'string' && text.trim()) {
    return { kind: 'draft', text: text.trim().slice(0, DRAFT_LIMIT) };
  }
  return null;
}
