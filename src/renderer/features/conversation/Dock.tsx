import type { ReactNode } from 'react';
import { useRuntime } from '@renderer/state/runtime';
import { Button, ErrorText } from '@renderer/ui/primitives';
import { StatusDot } from '@renderer/ui/components';
import { Composer } from './Composer';
import { reopen, switchNow, useDocks } from './dockStore';
import { isThinking, liveOf, useLive } from './liveStore';
import { PanelView } from './PanelView';

/**
 * The foot of a conversation, the one place to talk to its session: the message
 * box, or what Claude Code asks in its place.
 */
export function Dock({ taskId, cwd }: { taskId: string; cwd: string }) {
  const dock = useDocks((s) => s.docks[taskId]);
  switch (dock?.kind) {
    case undefined:
    case 'starting':
      return (
        <Standing>
          <p className="type-caption">Connecting to the session…</p>
        </Standing>
      );
    case 'switching':
      return (
        <Standing>
          <p className="type-heading">This session still runs for the terminal</p>
          <p className="type-caption">It changes over when Claude&apos;s turn ends.</p>
          <Button variant="secondary" size="sm" onClick={() => void switchNow(taskId)}>
            Restart it now
          </Button>
        </Standing>
      );
    case 'detached':
      return <Detached taskId={taskId} problem={dock.problem} />;
    case 'panel':
      return (
        // Another panel starts over: what was typed or ticked was for the last.
        <PanelView
          key={dock.rev}
          taskId={taskId}
          rev={dock.rev}
          panel={dock.panel}
          outcome={dock.outcome}
        />
      );
    case 'compose':
      return (
        <>
          <Now taskId={taskId} busy={dock.busy} promptComing={dock.promptComing} />
          <Composer taskId={taskId} cwd={cwd} busy={dock.busy} mode={dock.mode} />
        </>
      );
  }
}

function Standing({ children }: { children: ReactNode }) {
  return (
    <div className="mx-4 mb-4 flex flex-col items-start gap-2 rounded-xl border border-line bg-raised px-4 py-3">
      {children}
    </div>
  );
}

function Detached({ taskId, problem }: { taskId: string; problem: string | null }) {
  const stopped = useRuntime((s) => s.taskActivity[taskId]?.state) === 'stopped';
  return (
    <Standing>
      <p className="type-heading">
        {problem
          ? "Dash couldn't open the session"
          : stopped
            ? 'The session is stopped'
            : 'Detached from the session'}
      </p>
      {problem ? (
        <div className="type-caption">
          <ErrorText>{problem}</ErrorText>
        </div>
      ) : (
        <p className="type-caption">
          {stopped ? 'Its conversation is kept.' : 'It may still run under Claude Code.'}
        </p>
      )}
      <Button size="sm" onClick={() => void reopen(taskId)}>
        {problem ? 'Try again' : stopped ? 'Start it again' : 'Re-attach'}
      </Button>
    </Standing>
  );
}

/** What the turn does now, which the conversation shows only once it is done. */
function Now({
  taskId,
  busy,
  promptComing,
}: {
  taskId: string;
  busy: boolean;
  promptComing: boolean;
}) {
  const activity = useRuntime((s) => s.taskActivity[taskId]);
  const thinks = useLive((s) => isThinking(liveOf(s, taskId)));
  if (!busy) return null;
  const doing = activity?.state === 'busy' ? activity.tool?.label : undefined;
  return (
    <div className="flex items-center gap-2 px-6 pb-2">
      <StatusDot state={promptComing ? 'needs' : 'work'} />
      <span className="type-caption truncate">
        {promptComing
          ? 'Claude is about to ask you something'
          : (doing ?? (thinks ? 'Thinking' : 'Working'))}
        …
      </span>
    </div>
  );
}
