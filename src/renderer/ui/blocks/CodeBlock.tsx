import { memo, Suspense, use, useMemo } from 'react';
import { cn } from '@renderer/lib';
import { Copyable } from './Copyable';
import type { CodePart } from './highlight';

/**
 * Code on its own surface, in its language's colours, with a copy button that
 * shows while it is hovered or holds the keyboard. Long lines wrap. `copy` is
 * what the button gives where the code shown is laid out for reading; `capped`
 * keeps long code to a height it scrolls in. Code that `isGrowing` is coloured a
 * stretch of lines at a time, so a long one costs no more with each piece added.
 */
export const CodeBlock = memo(function CodeBlock({
  code,
  lang,
  copy = code,
  size = 'compact',
  capped = false,
  isGrowing = false,
}: {
  code: string;
  lang?: string;
  copy?: string;
  size?: 'compact' | 'prose';
  capped?: boolean;
  isGrowing?: boolean;
}) {
  return (
    <Copyable text={copy}>
      <pre
        className={cn(
          'rounded-lg bg-hover font-mono whitespace-pre-wrap wrap-anywhere',
          size === 'prose' ? 'px-3 py-2.5 text-sm' : 'px-2 py-1.5 text-xs',
          capped && 'scrollbar-thin-hover max-h-96 overflow-y-auto',
        )}
      >
        <code>
          {(isGrowing ? stretches(code) : [code]).map((stretch, i) => (
            <Coloured key={i} code={stretch} lang={lang} />
          ))}
        </code>
      </pre>
    </Copyable>
  );
});

const STRETCH_LINES = 40;

/** The code in stretches of lines, of which only the last changes as it grows. */
function stretches(code: string): string[] {
  const lines = code.split(/(?<=\n)/);
  return Array.from({ length: Math.ceil(lines.length / STRETCH_LINES) }, (_, i) =>
    lines.slice(i * STRETCH_LINES, (i + 1) * STRETCH_LINES).join(''),
  );
}

type Highlighter = typeof import('./highlight');

let highlighter: Highlighter | null = null;
let loading: Promise<Highlighter> | null = null;

/** The languages' grammars, in a chunk of their own: a window that shows no code never loads them. */
const loadHighlighter = () =>
  (loading ??= import('./highlight').then((loaded) => (highlighter = loaded)));

/** Plain for the moment the grammars take to load, once in a window; in colour from the start after that. */
const Coloured = memo(function Coloured({ code, lang }: { code: string; lang?: string }) {
  if (!lang) return code;
  return (
    <Suspense fallback={code}>
      <InColour code={code} lang={lang} />
    </Suspense>
  );
});

function InColour({ code, lang }: { code: string; lang: string }) {
  const { highlight } = highlighter ?? use(loadHighlighter());
  return useMemo(() => highlight(code, lang), [highlight, code, lang]).map(part);
}

function part(p: CodePart, key: number) {
  if (typeof p === 'string') return p;
  return (
    <span key={key} className={p.look}>
      {p.parts.map(part)}
    </span>
  );
}
