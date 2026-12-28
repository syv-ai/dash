import type { ReactNode } from 'react';
import { isNamed, type BackgroundTask } from '@shared/conversation/backgroundTasks';
import type { Artifact } from '@shared/conversation/artifact';
import type { LiveAgent, LiveScript } from '@shared/conversation/live';
import { runningTime } from '@shared/time';
import { openLink, useNow } from '@renderer/platform';
import { OptionButton } from '@renderer/ui/components';
import { Button, Keys } from '@renderer/ui/primitives';
import { TAKES_KEYS } from './dockFocus';
import { KeyArea } from './KeyArea';
import { liveOf, useLive } from './liveStore';
import { PanelFooter, type PanelProps } from './PanelFooter';
import { ArtifactName } from './ArtifactName';
import { useArtifacts } from './store';

const TICK_MS = 1000;

interface Row {
  id: string;
  name: ReactNode;
  /** Said under its name. */
  about: string | null;
  type: string;
  /** Milliseconds since the epoch; null where nobody knows. */
  startedAt: number | null;
  /** Said where that is not known. */
  state: string;
  open: () => void;
}

/** What Dash knows of a listed task: Claude Code's list has no times, and names a script by its command alone. */
function known(
  task: BackgroundTask,
  agents: LiveAgent[],
  scripts: LiveScript[],
): Pick<Row, 'name' | 'about' | 'startedAt'> {
  // Each is one row's, though two may read the same.
  const take = <T,>(from: T[], isIt: (one: T) => boolean): T | undefined => {
    const at = from.findIndex(isIt);
    return at < 0 ? undefined : from.splice(at, 1)[0];
  };
  const { name, about } = task;
  const script = take(scripts, (s) => isNamed(task, s.command) || isNamed(task, s.description));
  if (script) {
    const { description, startedAt } = script;
    return { name: description || name, about: description ? name : about, startedAt };
  }
  const agent = take(agents, ({ description }) => isNamed(task, description));
  return { name, about, startedAt: agent?.startedAt ?? null };
}

function rowsOf(
  taskId: string,
  tasks: readonly BackgroundTask[],
  live: { agents: LiveAgent[]; scripts: LiveScript[] },
  artifacts: readonly Artifact[],
  show: (task: BackgroundTask) => void,
): Row[] {
  // The latest first, as they are listed.
  const agents = [...live.agents].reverse();
  const scripts = live.scripts.filter(({ watches }) => watches === null).reverse();
  const listed = tasks.map((task) => ({
    id: task.key,
    type: task.type,
    state: task.state,
    ...known(task, agents, scripts),
    open: () => show(task),
  }));
  // Claude Code only counts these, as system tasks.
  const watches = live.scripts.flatMap(({ id, watches: url, startedAt }) => {
    if (url === null) return [];
    const artifact = artifacts.find((one) => one.url === url) ?? { url, title: '' };
    const name = <ArtifactName taskId={taskId} artifact={artifact} />;
    const about = 'Follows the page, and opens it';
    return [
      {
        id,
        name,
        about,
        type: 'Artifact',
        state: 'live',
        startedAt,
        open: () => void openLink(url),
      },
    ];
  });
  return [...listed, ...watches];
}

/** What runs in the background, a row for each: its name, its kind and for how long. */
export function BackgroundTasks({
  taskId,
  tasks,
  disabled,
  act,
}: Pick<PanelProps, 'taskId' | 'disabled' | 'act'> & { tasks: readonly BackgroundTask[] }) {
  const live = useLive((s) => liveOf(s, taskId));
  const artifacts = useArtifacts(taskId);
  const now = useNow(TICK_MS);
  const rows = rowsOf(taskId, tasks, live, artifacts, ({ key, label }) =>
    act({ do: 'open', key, label }),
  );
  const close = () => !disabled && act({ do: 'cancel' });
  const onKey = (key: string): boolean => {
    if (key === 'ArrowLeft') close();
    else if (key === 'ArrowRight' && document.activeElement instanceof HTMLButtonElement) {
      document.activeElement.click();
    } else return false;
    return true;
  };
  return (
    <KeyArea long={rows.length > MOST_WHOLE} onKey={onKey} onEscape={close}>
      {rows.length > 0 ? (
        <div
          {...TAKES_KEYS}
          className="scrollbar-thin-hover -mx-2.5 flex min-h-0 flex-col gap-0.5 overflow-y-auto"
        >
          {rows.map(({ id, name, about, type, startedAt, state, open }) => (
            <OptionButton
              key={id}
              disabled={disabled}
              onClick={open}
              detail={
                <span className="flex gap-3">
                  <span className="conversation-wide w-16">{type}</span>
                  <span className="w-14 text-right tabular-nums">
                    {startedAt === null ? capitalized(state) : runningTime(now - startedAt)}
                  </span>
                </span>
              }
            >
              <span className="block truncate">{name}</span>
              {about && <span className="type-caption block truncate">{about}</span>}
            </OptionButton>
          ))}
        </div>
      ) : (
        <p className="type-body">Nothing runs in the background.</p>
      )}
      <PanelFooter>
        {rows.length > 0 && <KeyHelp />}
        <Button
          {...(!rows.length && TAKES_KEYS)}
          variant="ghost"
          size="sm"
          disabled={disabled}
          onClick={close}
        >
          Close
        </Button>
      </PanelFooter>
    </KeyArea>
  );
}

const MOST_WHOLE = 5;

const capitalized = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

const KEYS = [
  { keys: ['↑', '↓'], does: 'Choose' },
  { keys: ['↵'], does: 'Open' },
  { keys: ['←'], does: 'Back' },
];

function KeyHelp() {
  return (
    <div aria-hidden className="conversation-wide mr-auto self-center">
      <div className="type-caption flex items-center gap-3">
        {KEYS.map(({ keys, does }) => (
          <span key={does} className="flex items-center gap-1.5">
            <Keys keys={keys} />
            {does}
          </span>
        ))}
      </div>
    </div>
  );
}
