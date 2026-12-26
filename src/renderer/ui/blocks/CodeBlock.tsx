import { memo, useMemo } from 'react';
import { cn } from '@renderer/lib';
import { CopyButton } from './CopyButton';
import { highlight, type CodePart } from './highlight';

/**
 * Code on its own surface, in its language's colours, with a copy button that
 * shows while it is hovered or holds the keyboard. Long lines wrap. `copy` is
 * what the button gives where the code shown is laid out for reading; `capped`
 * keeps long code to a height it scrolls in.
 */
export const CodeBlock = memo(function CodeBlock({
  code,
  lang,
  copy = code,
  size = 'compact',
  capped = false,
}: {
  code: string;
  lang?: string;
  copy?: string;
  size?: 'compact' | 'prose';
  capped?: boolean;
}) {
  const parts = useMemo(() => highlight(code, lang), [code, lang]);
  return (
    <div className="group/code relative">
      <pre
        className={cn(
          'rounded-lg bg-hover font-mono whitespace-pre-wrap wrap-anywhere',
          size === 'prose' ? 'px-3 py-2.5 text-sm' : 'px-2 py-1.5 text-xs',
          capped && 'scrollbar-thin-hover max-h-96 overflow-y-auto',
        )}
      >
        <code>{parts.map(part)}</code>
      </pre>
      <div className="absolute top-1.5 right-1.5 rounded-md bg-raised opacity-0 transition-opacity group-focus-within/code:opacity-100 group-hover/code:opacity-100 has-data-copied:opacity-100">
        <CopyButton text={copy} />
      </div>
    </div>
  );
});

function part(p: CodePart, key: number) {
  if (typeof p === 'string') return p;
  return (
    <span key={key} className={p.look}>
      {p.parts.map(part)}
    </span>
  );
}
