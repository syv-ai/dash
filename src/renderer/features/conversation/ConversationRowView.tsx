import { memo, type ReactNode } from 'react';
import {
  Bot,
  FilePen,
  FileText,
  Globe,
  Search,
  Sparkles,
  Terminal,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import type { ConversationRow, CutText } from '@shared/conversation';
import { ipc } from '@renderer/platform';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  DisclosureChevron,
  FailMark,
} from '@renderer/ui/primitives';
import { Markdown } from '@renderer/ui/components';
import { LineStats } from '@renderer/ui/blocks';
import { cn } from '@renderer/lib';
import { lineCounts, shownPath, toolName } from './toolLook';

type RowOf<K extends ConversationRow['kind']> = Extract<ConversationRow, { kind: K }>;

/** One row. An entry never changes once written, and a tool's row only gains its result. */
export const ConversationRowView = memo(
  function ConversationRowView({ row, cwd }: { row: ConversationRow; cwd: string }) {
    switch (row.kind) {
      case 'you':
        return <You row={row} />;
      case 'claude':
        return (
          <div className="type-body text-ink">
            <Markdown text={row.text.text} />
            <Cut text={row.text} />
          </div>
        );
      case 'tool':
        return <Tool row={row} cwd={cwd} />;
      case 'notice':
        return <Notice row={row} />;
      case 'output':
        return <CodeText text={row.text} />;
    }
  },
  (a, b) =>
    a.cwd === b.cwd &&
    a.row.id === b.row.id &&
    (a.row.kind === 'tool' && a.row.result) === (b.row.kind === 'tool' && b.row.result),
);

function You({ row: { text, images } }: { row: RowOf<'you'> }) {
  return (
    <div className="mt-2 max-w-5/6 self-end rounded-xl bg-hover px-3 py-2 text-base text-ink">
      <p className="whitespace-pre-wrap wrap-anywhere">{text.text}</p>
      <Cut text={text} />
      {images > 0 && (
        <p className="type-caption">{images === 1 ? '1 image' : `${images} images`}</p>
      )}
    </div>
  );
}

const TOOL_ICONS: Record<string, LucideIcon> = {
  Agent: Bot,
  Bash: Terminal,
  Edit: FilePen,
  Glob: Search,
  Grep: Search,
  NotebookEdit: FilePen,
  Read: FileText,
  Skill: Sparkles,
  WebFetch: Globe,
  WebSearch: Globe,
  Write: FilePen,
};

/** A tool call on one line; what it was given and gave back unfold under it. */
function Tool({ row, cwd }: { row: RowOf<'tool'>; cwd: string }) {
  const { name, input, result } = row;
  const home = ipc().getHomeDir();
  const Icon = TOOL_ICONS[name] ?? Wrench;
  const patches = result?.patches ?? [];
  const isEdit = patches.some(({ file }) => file === null);
  const { add, del } = lineCounts(patches);
  return (
    <Fold
      head={
        <>
          <Icon size={14} strokeWidth={1.8} className="shrink-0 text-icon" />
          <span className="shrink-0 text-ink">{toolName(name)}</span>
          <span className="min-w-0 truncate text-ink-3">{shownPath(input.title, cwd, home)}</span>
          <span className="flex shrink-0 items-center gap-2">
            <LineStats add={add} del={del} />
            {result?.outcome === 'failed' && <FailMark />}
            {result?.outcome === 'declined' && <span className="type-caption">Declined</span>}
          </span>
        </>
      }
    >
      {!isEdit && <CodeText text={input.text} />}
      {!isEdit && result?.output.text && <CodeText text={result.output} />}
      {patches.map(({ file, lines }) => (
        <div key={file}>
          {file && <p className="type-caption pb-1">{shownPath(file, cwd, home)}</p>}
          <Patch lines={lines} />
        </div>
      ))}
    </Fold>
  );
}

function Notice({ row: { text, detail } }: { row: RowOf<'notice'> }) {
  if (!detail) return <p className="type-caption self-center text-center">{text}</p>;
  return (
    <Fold head={<span className="min-w-0 truncate text-ink-3">{text}</span>}>
      <div className="type-body py-1">
        <Markdown text={detail.text} />
        <Cut text={detail} />
      </div>
    </Fold>
  );
}

function Fold({ head, children }: { head: ReactNode; children: ReactNode }) {
  return (
    <Collapsible className="-mx-2 -my-2">
      <CollapsibleTrigger className="flex h-7 w-full min-w-0 items-center gap-2 rounded-lg px-2 text-left text-base transition-colors hover:bg-hover">
        {head}
        <DisclosureChevron className="ml-auto" />
      </CollapsibleTrigger>
      <CollapsibleContent lazy>
        <div className="flex flex-col gap-1.5 py-1 pr-2 pl-7.5">{children}</div>
      </CollapsibleContent>
    </Collapsible>
  );
}

const CODE_BOX = 'max-h-96 overflow-y-auto rounded-lg bg-ground py-2 font-mono text-sm text-ink-2';

function CodeText({ text }: { text: CutText }) {
  return (
    <div>
      <pre className={cn(CODE_BOX, 'px-3 whitespace-pre-wrap wrap-anywhere')}>{text.text}</pre>
      <Cut text={text} />
    </div>
  );
}

function Patch({ lines }: { lines: string[] }) {
  return (
    <pre className={CODE_BOX}>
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

function Cut({ text: { cut } }: { text: CutText }) {
  if (!cut) return null;
  return <p className="type-caption">{cut.toLocaleString()} more characters not shown</p>;
}
