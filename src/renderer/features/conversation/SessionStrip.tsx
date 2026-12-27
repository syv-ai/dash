import type { KeyboardEvent, ReactNode } from 'react';
import { Shapes, Terminal } from 'lucide-react';
import type { Artifact } from '@shared/conversation/artifact';
import type { LiveAgent, LiveScript } from '@shared/conversation/live';
import { runningTime } from '@shared/time';
import { useNow } from '@renderer/platform';
import { StatusDot } from '@renderer/ui/components';
import { useRovingList, type RovingRow } from '@renderer/ui/hooks';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  EasedHeight,
  Fade,
  TraceAction,
} from '@renderer/ui/primitives';
import { cn, formatTokens, plural } from '@renderer/lib';
import { ArtifactItems } from './ArtifactItems';
import { ArtifactName } from './ArtifactName';
import { RUNNING } from './dockFocus';
import { showRunning } from './dockStore';
import { liveOf, useLive } from './liveStore';
import { useArtifacts } from './store';

const TICK_MS = 1000;

/** One line of the strip: a row of its list, which a press or Enter opens. An artifact's opens its menu, by itself. */
interface Line {
  key: string;
  label: string;
  open?: () => void;
  draw: (row: RovingRow) => ReactNode;
}

/**
 * What goes with the conversation, under the message box: the subagents and
 * scripts that run, each gone once it ends, and the artifacts made in it. One
 * list to the keyboard, which `onLeave` takes back to the box, above the first line.
 */
export function SessionStrip({ taskId, onLeave }: { taskId: string; onLeave: () => void }) {
  const agents = useLive((s) => liveOf(s, taskId).agents);
  const tasks = useLive((s) => liveOf(s, taskId).scripts);
  const watched = tasks.flatMap(({ watches }) => watches ?? []);
  const made = withWatched(useArtifacts(taskId), watched);
  const [latest] = made;
  const lines: Line[] = [
    ...agents.map((agent) => {
      const open = () => void showRunning(taskId, agent.description);
      return {
        key: agent.id,
        label: agent.name ?? agent.type,
        open,
        draw: (row: RovingRow) => <Subagent agent={agent} open={open} row={row} />,
      };
    }),
    ...tasks
      .filter(({ watches }) => watches === null)
      .map((script) => {
        const open = () => void showRunning(taskId, script.command);
        return {
          key: script.id,
          label: script.description || script.command,
          open,
          draw: (row: RovingRow) => <Script script={script} open={open} row={row} />,
        };
      }),
    ...(latest
      ? [
          {
            key: latest.url,
            label: latest.title,
            draw: (row: RovingRow) => (
              <Artifacts taskId={taskId} made={made} watched={watched} row={row} />
            ),
          },
        ]
      : []),
  ];
  const list = useRovingList({
    nodes: lines.map(({ key, label }) => ({ key, label, depth: 0, focusable: true })),
    selectedIndex: 0,
    onOpen: (index) => lines[index]?.open?.(),
  });
  const isEmpty = lines.length === 0;
  const onKeyDown = (e: KeyboardEvent) => {
    const at = e.target as HTMLElement;
    // An open menu's keys come by here too, though it stands elsewhere on the page.
    const isEscape = e.key === 'Escape' && e.currentTarget.contains(at);
    if (isEscape || (e.key === 'ArrowUp' && at.dataset.key === lines[0]?.key)) {
      e.preventDefault();
      onLeave();
    } else list.onKeyDown(e);
  };
  return (
    <EasedHeight>
      {!isEmpty && (
        <Fade>
          <ul
            {...RUNNING}
            ref={list.listRef}
            aria-label="Under way in this session"
            onKeyDown={onKeyDown}
            className="scrollbar-thin-hover -mx-3 mb-3 max-h-40 overflow-y-auto"
          >
            {lines.map(({ key, draw }) => (
              <li key={key}>{draw(list.rowProps(key))}</li>
            ))}
          </ul>
        </Fade>
      )}
    </EasedHeight>
  );
}

/** The artifacts still attached, with one that is watched, though the conversation doesn't tell of it: a resumed session's, before its first turn. */
const withWatched = (
  made: readonly Artifact[],
  watched: readonly string[],
): readonly Artifact[] => [
  ...made.filter(({ isDetached }) => !isDetached),
  ...watched
    .filter((url) => !made.some((artifact) => artifact.url === url))
    .map((url) => ({ url, title: '', isDetached: false })),
];

interface LineProps {
  open: () => void;
  row: RovingRow;
}

/** A script by what it is for, or by its command. */
function Script({ script, open, row }: LineProps & { script: LiveScript }) {
  const { description, command, startedAt } = script;
  const now = useNow(TICK_MS);
  const line = command.trim().split('\n')[0]!;
  return (
    <TraceAction
      icon={<Terminal size={14} strokeWidth={1.8} />}
      title={description || line || 'Watching'}
      isRunning
      description={description && line}
      detail={startedAt === null ? 'Running' : runningTime(now - startedAt)}
      onPress={open}
      row={row}
    />
  );
}

/** The artifact last made or changed, by its title, and the others behind a count, each with its menu: they stay until they are detached. One that is kept in step with the session says so. */
function Artifacts({
  taskId,
  made,
  watched,
  row,
}: {
  taskId: string;
  made: readonly Artifact[];
  watched: readonly string[];
  row: RovingRow;
}) {
  const [latest, ...others] = made;
  if (!latest) return null;
  const isLive = watched.includes(latest.url);
  return (
    <TraceAction
      icon={<Shapes size={14} strokeWidth={1.8} className={cn(isLive && 'text-state-idle')} />}
      title={<ArtifactName taskId={taskId} artifact={latest} />}
      detail={
        <>
          {isLive && <span className="text-state-idle">Live</span>}
          {others.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="bare" aria-label={`${plural(others.length, 'more artifact')}`}>
                  {others.length} more
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {others.map((artifact) => (
                  <DropdownMenuSub key={artifact.url}>
                    <DropdownMenuSubTrigger>
                      <span className="mr-auto">
                        <ArtifactName taskId={taskId} artifact={artifact} />
                      </span>
                      {watched.includes(artifact.url) && (
                        <span className="pl-3 text-state-idle">Live</span>
                      )}
                    </DropdownMenuSubTrigger>
                    <DropdownMenuSubContent>
                      <ArtifactItems taskId={taskId} artifact={artifact} />
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </>
      }
      menu={<ArtifactItems taskId={taskId} artifact={latest} />}
      row={row}
    />
  );
}

const STATE_WORDS: Record<LiveAgent['status'], string | null> = {
  pending: 'Starting',
  running: null,
  waiting: 'Waiting for its own subagents',
  idle: 'Idle',
};

function Subagent({ agent, open, row }: LineProps & { agent: LiveAgent }) {
  const { status, tokens } = agent;
  const now = useNow(TICK_MS);
  const facts = [
    STATE_WORDS[status],
    runningTime(now - agent.startedAt),
    tokens > 0 && `${formatTokens(tokens)} tokens`,
  ].filter(Boolean);
  return (
    <TraceAction
      icon={
        <StatusDot
          state={status === 'idle' ? 'idle' : 'work'}
          label={STATE_WORDS[status] ?? 'Running'}
        />
      }
      title={agent.name ?? agent.type}
      isRunning={status === 'running'}
      description={agent.description}
      detail={facts.join(' · ')}
      onPress={open}
      row={row}
    />
  );
}
