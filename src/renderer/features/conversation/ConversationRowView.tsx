import { memo, useState, type ReactNode } from 'react';
import {
  Ban,
  Bot,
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
  Bubble,
  Marker,
  MarkerContent,
  Message,
  Tooltip,
  TraceCollapsible,
} from '@renderer/ui/primitives';
import { CodeBlock, LineStats, Markdown } from '@renderer/ui/blocks';
import { cn } from '@renderer/lib';
import { ContextView } from './ContextView';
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
          <Said row={row} taskId={taskId}>
            <Bubble variant="ghost">
              <Markdown text={row.text.text} size="prose" isGrowing={isGrowing} parts={LINKED} />
              <Cut text={row.text} />
            </Bubble>
          </Said>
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
        return row.of === 'command' ? <Told text={row.text} /> : <Printed text={row.text} />;
      case 'context':
        return <ContextView text={row.text} cwd={cwd} />;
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
function Said({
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
      <Message align={row.kind === 'you' ? 'end' : 'start'}>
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
      </Message>
    </MessageMenu>
  );
}

function You({ row, taskId }: { row: RowOf<'you'>; taskId: string }) {
  const { text, images } = row;
  return (
    <Said row={row} taskId={taskId}>
      <Bubble variant="muted">
        <p className="whitespace-pre-wrap wrap-anywhere">
          <MessageText taskId={taskId} text={text.text} />
        </p>
        <Cut text={text} />
        {images > 0 && (
          <p className="type-caption">{images === 1 ? '1 image' : `${images} images`}</p>
        )}
      </Bubble>
    </Said>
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

/** How a call stands: a mark at its line's end where it hasn't ended by itself, its words only where it isn't the usual. */
const CALL_STATES: Record<CallState, { mark?: ReactNode; label: string; quiet?: boolean }> = {
  running: {
    mark: <Loader2 {...MARK} className="animate-spin text-state-work" />,
    label: 'Running',
    quiet: true,
  },
  // The tool's own icon turns green or red instead.
  done: { label: 'Completed', quiet: true },
  failed: { label: 'Failed', quiet: true },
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
    <span key={now} className={cn('flex empty:hidden', hasChanged && 'animate-fade-in')}>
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
    <TraceCollapsible
      icon={
        <Icon
          size={14}
          strokeWidth={1.8}
          className={cn(
            'transition-colors',
            state === 'done' && 'text-state-idle',
            state === 'failed' && 'text-state-fail',
          )}
        />
      }
      title={toolName(name)}
      isRunning={state === 'running'}
      description={
        isPath ? (
          <FileLink filePath={input.title} line={patches[0]?.at ?? undefined}>
            {title}
          </FileLink>
        ) : (
          title
        )
      }
      detail={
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
    </TraceCollapsible>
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
      <Marker>
        <MarkerContent>
          <LinkedText text={text} />
        </MarkerContent>
        <RemoteControlCode taskId={taskId} text={text} />
      </Marker>
    );
  }
  return (
    <TraceCollapsible title={text}>
      <div className="type-prose">
        <Markdown text={detail.text} size="prose" parts={LINKED} />
        <Cut text={detail} />
      </div>
    </TraceCollapsible>
  );
}

/** What lines up only in the terminal's font: a drawing, a tree, columns. */
const DRAWN = /[\u2500-\u259f\u26c0-\u26c3]|\S {3,}\S/;

/** `text` for Markdown, its `<name>`s kept: a command means a placeholder by one, never HTML. */
const withPlaceholders = (text: string) =>
  text.replace(/`[^`]*`|<(?=[A-Za-z/!])/g, (found) => (found === '<' ? '\\<' : found));

/** What one of Claude Code's own commands answered: a note, or text where it has more to say. */
function Told({ text }: { text: CutText }) {
  const words = text.text.trim();
  if (DRAWN.test(words)) return <Printed text={text} />;
  if (!words.includes('\n')) {
    return (
      <Marker>
        <MarkerContent>
          <Markdown text={withPlaceholders(words)} parts={LINKED} />
        </MarkerContent>
      </Marker>
    );
  }
  return (
    <div className="type-prose">
      <Markdown text={withPlaceholders(words)} size="prose" parts={LINKED} />
      <Cut text={text} />
    </div>
  );
}

/** Text as a tool or a shell command took or gave it. */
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
