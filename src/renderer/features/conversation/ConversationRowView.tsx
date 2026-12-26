import { memo, useId, useState, type ReactNode } from 'react';
import {
  Ban,
  Bot,
  Check,
  CircleSlash,
  FilePen,
  FileText,
  Globe,
  Loader2,
  Search,
  Sparkles,
  Terminal,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import type { ConversationRow, CutText } from '@shared/conversation';
import { dateTime, timeOfDay } from '@shared/time';
import { ipc } from '@renderer/platform';
import { isAbsolutePath } from '@shared/paths';
import {
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  DisclosureChevron,
  FailMark,
  Tooltip,
} from '@renderer/ui/primitives';
import { CodeBlock, LineStats, Markdown } from '@renderer/ui/blocks';
import { cn } from '@renderer/lib';
import { FileLink } from './FileLink';
import { MessageMenu } from './MessageMenu';
import { MessageText } from './MessageText';
import { RemoteControlCode } from './RemoteControlCode';
import { breakCommands } from './shellBreaks';
import { callState, lineCounts, shownPath, toolName, type CallState } from './toolLook';
import { LINKED, LinkedText } from './LinkedText';

type RowOf<K extends ConversationRow['kind']> = Extract<ConversationRow, { kind: K }>;

interface RowProps {
  row: ConversationRow;
  taskId: string;
  /** The task's folder, which paths are shown from. */
  cwd: string;
  /** Claude is in a turn, so a call with no result yet may still run. */
  isLive: boolean;
  /** Its session is there, so what a call left running in the background still may. */
  isAwake: boolean;
  /** Claude is still writing it. */
  isGrowing?: boolean;
}

/** One row. An entry never changes once written; a tool's row only gains its result, or ends without one. */
export const ConversationRowView = memo(
  function ConversationRowView({ row, taskId, cwd, isLive, isAwake, isGrowing }: RowProps) {
    switch (row.kind) {
      case 'you':
        return <You row={row} taskId={taskId} />;
      case 'claude':
        return (
          <Message row={row} taskId={taskId}>
            <div className="type-prose">
              <Markdown text={row.text.text} size="prose" isGrowing={isGrowing} parts={LINKED} />
              <Cut text={row.text} />
            </div>
          </Message>
        );
      case 'tool':
        return (
          <Tool
            row={row}
            cwd={cwd}
            state={callState(row, { isLive, isAwake })}
            isGrowing={isGrowing}
          />
        );
      case 'notice':
        return <Notice row={row} taskId={taskId} />;
      case 'output':
        return <Printed text={row.text} />;
    }
  },
  (a, b) =>
    a.cwd === b.cwd &&
    a.taskId === b.taskId &&
    a.row.id === b.row.id &&
    (a.row.kind !== 'tool' ||
      b.row.kind !== 'tool' ||
      (a.row.result === b.row.result && callState(a.row, a) === callState(b.row, b))),
);

/** What someone said, its time beside it (`conversation-time`). */
function Message({
  row,
  taskId,
  children,
}: {
  row: RowOf<'you' | 'claude'>;
  taskId: string;
  children: ReactNode;
}) {
  return (
    <MessageMenu taskId={taskId} text={row.text.text}>
      <div className="relative flex flex-col">
        {row.at !== null && (
          <Tooltip content={dateTime(row.at)}>
            <time
              dateTime={new Date(row.at).toISOString()}
              className={cn(
                'type-caption conversation-time tabular-nums',
                // On its first line's baseline, inside the bubble for yours.
                row.kind === 'you' ? 'top-3' : 'top-1',
              )}
            >
              {timeOfDay(row.at)}
            </time>
          </Tooltip>
        )}
        {children}
      </div>
    </MessageMenu>
  );
}

function You({ row, taskId }: { row: RowOf<'you'>; taskId: string }) {
  const { text, images } = row;
  return (
    <Message row={row} taskId={taskId}>
      <div className="type-prose max-w-5/6 self-end rounded-xl bg-hover px-3.5 py-2">
        <p className="whitespace-pre-wrap wrap-anywhere">
          <MessageText taskId={taskId} text={text.text} />
        </p>
        <Cut text={text} />
        {images > 0 && (
          <p className="type-caption">{images === 1 ? '1 image' : `${images} images`}</p>
        )}
      </div>
    </Message>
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

const MARK = { size: 14, strokeWidth: 1.8, 'aria-hidden': true } as const;

/** How a call stands: its colour in the mark alone, its words only where it isn't the usual. */
const CALL_STATES: Record<CallState, { mark: ReactNode; label: string; quiet?: boolean }> = {
  running: {
    mark: <Loader2 {...MARK} className="animate-spin text-state-work" />,
    label: 'Running',
    quiet: true,
  },
  done: {
    mark: <Check {...MARK} className="text-state-idle" />,
    label: 'Completed',
    quiet: true,
  },
  failed: { mark: <FailMark />, label: 'Failed' },
  declined: { mark: <Ban {...MARK} className="text-icon" />, label: 'Declined' },
  stopped: { mark: <CircleSlash {...MARK} className="text-icon" />, label: 'Stopped' },
};

function CallMark({ state }: { state: CallState }) {
  const { mark, label, quiet } = CALL_STATES[state];
  return (
    <span className="type-caption flex items-center gap-1.5">
      <span className={cn(quiet && 'sr-only')}>{label}</span>
      {mark}
    </span>
  );
}

/** What a call says of itself: another word or mark than it began with fades in. */
function Changing({ now, children }: { now: string; children: ReactNode }) {
  const [first] = useState(now);
  const [hasChanged, setHasChanged] = useState(false);
  if (now !== first && !hasChanged) setHasChanged(true);
  return (
    <span key={now} className={cn('flex', hasChanged && 'animate-fade-in')}>
      {children}
    </span>
  );
}

/** A tool call on one line; what it was given and gave back unfold under it. */
function Tool({
  row,
  cwd,
  state,
  isGrowing = false,
}: {
  row: RowOf<'tool'>;
  cwd: string;
  state: CallState;
  isGrowing?: boolean;
}) {
  const { name, input, result } = row;
  const home = ipc().getHomeDir();
  const Icon = TOOL_ICONS[name] ?? Wrench;
  const patches = result?.patches ?? [];
  const isEdit = patches.some(({ file }) => file === null);
  const { add, del } = lineCounts(patches);
  const title = shownPath(input.title, cwd, home);
  // A path half written may name another file, and a command's first word a program.
  const isPath = !isGrowing && !input.command && isAbsolutePath(input.title);
  return (
    <Fold
      icon={<Icon size={14} strokeWidth={1.8} className="shrink-0 text-icon" />}
      name={<span className="text-ink">{toolName(name)}</span>}
      title={
        isPath ? (
          <FileLink filePath={input.title} line={patches[0]?.at ?? undefined}>
            {title}
          </FileLink>
        ) : (
          title
        )
      }
      marks={
        <>
          <Changing now={`${add} ${del}`}>
            <LineStats add={add} del={del} />
          </Changing>
          <Changing now={state}>
            <CallMark state={state} />
          </Changing>
        </>
      }
    >
      {input.command ? (
        <>
          {input.text.text && (
            <p className="type-caption whitespace-pre-wrap wrap-anywhere">{input.text.text}</p>
          )}
          <Command text={input.command} tool={name} />
        </>
      ) : (
        !isEdit && <Printed text={input.text} />
      )}
      {!isEdit && result?.output.text && <Printed text={result.output} />}
      {patches.map((patch) => (
        <div key={patch.file}>
          {patch.file && (
            <p className="type-caption flex gap-3 pb-1">
              <span className="min-w-0 wrap-anywhere">
                <FileLink filePath={patch.file} line={patch.at ?? undefined}>
                  {shownPath(patch.file, cwd, home)}
                </FileLink>
              </span>
              <LineStats add={patch.add} del={patch.del} />
            </p>
          )}
          <Patch lines={patch.lines} />
        </div>
      ))}
    </Fold>
  );
}

/** A shell command, a line for each it chains; copied as it was given. */
function Command({ text, tool }: { text: CutText; tool: string }) {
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

function Notice({ row: { text, detail }, taskId }: { row: RowOf<'notice'>; taskId: string }) {
  if (!detail) {
    return (
      <div className="flex flex-col items-center gap-2">
        <p className="type-caption text-center wrap-anywhere">
          <LinkedText text={text} />
        </p>
        <RemoteControlCode taskId={taskId} text={text} />
      </div>
    );
  }
  return (
    <Fold name={<span className="text-ink-3">{text}</span>}>
      <div className="type-prose py-1">
        <Markdown text={detail.text} size="prose" parts={LINKED} />
        <Cut text={detail} />
      </div>
    </Fold>
  );
}

/** A line that unfolds, pressed anywhere on it but a link in its `title`. Its button is named by all it says. */
function Fold({
  icon,
  name,
  title,
  marks,
  children,
}: {
  icon?: ReactNode;
  name: ReactNode;
  title?: ReactNode;
  marks?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  const [nameId, titleId, marksId] = [`${id}name`, `${id}title`, `${id}marks`];
  return (
    <Collapsible className="group/disclosure -mx-2">
      <div className="stretch-host flex h-8 items-center gap-2 rounded-lg px-2 text-base transition-colors hover:bg-hover">
        {icon}
        <CollapsibleTrigger asChild>
          <Button
            variant="bare"
            stretched
            aria-labelledby={`${nameId} ${titleId} ${marksId}`}
            className={cn('text-left', title === undefined ? 'min-w-0' : 'shrink-0')}
          >
            <span id={nameId} className="block truncate">
              {name}
            </span>
          </Button>
        </CollapsibleTrigger>
        <span id={titleId} className="min-w-0 truncate-control text-ink-3">
          {title}
        </span>
        <span id={marksId} className="ml-auto flex shrink-0 items-center gap-3">
          {marks}
        </span>
        <DisclosureChevron />
      </div>
      <CollapsibleContent lazy fades>
        <div className="flex flex-col gap-2 pt-1 pr-2 pb-3 pl-7.5">{children}</div>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** Text as a tool or a command took or gave it. */
function Printed({ text }: { text: CutText }) {
  return (
    <div>
      <CodeBlock code={text.text} size="prose" capped />
      <Cut text={text} />
    </div>
  );
}

function Patch({ lines }: { lines: string[] }) {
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

function Cut({ text: { cut } }: { text: CutText }) {
  if (!cut) return null;
  return <p className="type-caption">{cut.toLocaleString()} more characters not shown</p>;
}
