/*
 * The static seam for a control's markup: render it to HTML in Node (no DOM
 * here) and read its elements' attributes. What a click or
 * a key does is checked over CDP in the app; this pins what the markup says
 * (roles, aria, the value shown, what binds a label to its control).
 */
import type * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

export interface Tag {
  name: string;
  attrs: Record<string, string>;
  classes: Set<string>;
}

const ENTITIES: Record<string, string> = {
  '&quot;': '"',
  '&#x27;': "'",
  '&lt;': '<',
  '&gt;': '>',
  '&amp;': '&',
};
const unescape = (s: string) => s.replace(/&(?:quot|#x27|lt|gt|amp);/g, (e) => ENTITIES[e] ?? e);

/** Every opening tag in `element`'s markup, in document order. */
export const tags = (element: React.ReactElement): Tag[] =>
  parseTags(renderToStaticMarkup(element));

function parseTags(html: string): Tag[] {
  return [...html.matchAll(/<([a-z][\w-]*)((?:\s+[^\s=>/]+(?:="[^"]*")?)*)\s*\/?>/g)].map(
    ([, name = '', rest = '']) => {
      const attrs: Record<string, string> = {};
      for (const [, key = '', value = ''] of rest.matchAll(/\s([^\s=>/]+)(?:="([^"]*)")?/g))
        attrs[key] = unescape(value);
      return { name, attrs, classes: new Set((attrs.class ?? '').split(/\s+/).filter(Boolean)) };
    },
  );
}

/** The tag right around `text`, which is all it holds before any child. */
export function wrapping(element: React.ReactElement, text: string): Tag {
  const html = renderToStaticMarkup(element);
  const at = html.indexOf(`>${text}`);
  if (at < 0) throw new Error(`no "${text}" right inside a tag in ${html}`);
  return parseTags(html.slice(0, at + 1)).at(-1)!;
}

/** The outermost element's tag. */
export const root = (element: React.ReactElement): Tag => find(element, () => true);

/** The first tag that matches; throws with the markup when none does. */
export function find(element: React.ReactElement, match: (t: Tag) => boolean): Tag {
  const found = tags(element).find(match);
  if (!found) throw new Error(`no matching tag in ${renderToStaticMarkup(element)}`);
  return found;
}

/** The first tag with this role. */
export const byRole = (element: React.ReactElement, role: string) =>
  find(element, (t) => t.attrs.role === role);
