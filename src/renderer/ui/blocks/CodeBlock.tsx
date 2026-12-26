import { memo, useMemo } from 'react';
import { cn } from '@renderer/lib';
import { CopyButton } from './CopyButton';
import { highlight, type CodePart } from './highlight';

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
    <div className="group/code relative">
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
      <div className="absolute top-1.5 right-1.5 rounded-md bg-raised opacity-0 transition-opacity group-focus-within/code:opacity-100 group-hover/code:opacity-100 has-data-copied:opacity-100">
        <CopyButton text={copy} />
      </div>
    </div>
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

const Coloured = memo(function Coloured({ code, lang }: { code: string; lang?: string }) {
  return useMemo(() => highlight(code, lang), [code, lang]).map(part);
});

function part(p: CodePart, key: number) {
  if (typeof p === 'string') return p;
  return (
    <span key={key} className={p.look}>
      {p.parts.map(part)}
    </span>
  );
}
