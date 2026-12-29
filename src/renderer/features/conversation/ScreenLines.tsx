import { cn } from '@renderer/lib';

/** Lines of Claude Code's screen word for word, the one the cursor is on marked. */
export function ScreenLines({
  lines,
  cursor = null,
}: {
  lines: readonly string[];
  cursor?: number | null;
}) {
  return (
    <pre className="rounded-lg bg-ground py-2 font-mono text-sm text-ink-2">
      {lines.map((line, i) => (
        <div
          key={i}
          className={cn(
            'px-3 whitespace-pre-wrap wrap-anywhere',
            i === cursor && 'bg-select text-ink',
          )}
        >
          {line}
        </div>
      ))}
    </pre>
  );
}
