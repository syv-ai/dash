import type { CutText } from '@shared/conversation/transcript';
import { CodeBlock } from '@renderer/ui/blocks';
import { TraceText } from '@renderer/ui/primitives';
import { cn } from '@renderer/lib';
import { breakCommands } from './shellBreaks';

/** A shell command, a line for each it chains; copied as it was given. */
export function Command({ text, tool }: { text: CutText; tool: string }) {
  const isBash = tool === 'Bash';
  return (
    <div>
      <CodeBlock
        code={isBash ? breakCommands(text.text) : text.text}
        lang={isBash ? 'bash' : undefined}
        copy={text.text}
        size="prose"
        capped
      />
      <Cut text={text} />
    </div>
  );
}

/** What an edit changes: `+`, `-` or a space, then the line. */
export function Patch({ lines }: { lines: string[] }) {
  return (
    <pre className="max-h-96 overflow-y-auto rounded-lg bg-hover py-2 font-mono text-sm">
      {lines.map((line, i) => (
        <div
          key={i}
          className={cn(
            'px-3 whitespace-pre-wrap wrap-anywhere',
            line.startsWith('+') && 'bg-loc-add/15',
            line.startsWith('-') && 'bg-loc-del/15',
          )}
        >
          {line}
        </div>
      ))}
    </pre>
  );
}

/** How much of a text was left out, if any. */
export function Cut({ text: { cut } }: { text: CutText }) {
  if (!cut) return null;
  return <TraceText isQuiet>{cut.toLocaleString()} more characters not shown</TraceText>;
}
