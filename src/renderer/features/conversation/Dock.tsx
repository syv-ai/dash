import type { ReactNode } from 'react';
import type { Dock as DockState } from '@shared/conversation/dock';
import { useRuntime } from '@renderer/state/runtime';
import {
  Button,
  EasedHeight,
  ErrorText,
  Fade,
  Marker,
  MarkerContent,
} from '@renderer/ui/primitives';
import { StatusDot } from '@renderer/ui/components';
import { Composer } from './Composer';
import { TAKES_KEYS } from './dockFocus';
import { dockIn, reopen, switchNow, useDocks } from './dockStore';
import { isThinking, liveOf, useLive } from './liveStore';
import { FolderContext } from './FileLink';
import { Help } from './Help';
import { ModPane } from './ModPane';
import { useHelp } from './ownPages';
import { PanelView } from './PanelView';
import { showTerminal } from './showsConversation';
import { SideChat } from './SideChat';

/**
 * The foot of a conversation, the one place to talk to its session: the message
 * box, or what Claude Code asks in its place, or the box's own shortcuts. One gives way to the other in a fade.
 */
export function Dock({ taskId, cwd }: { taskId: string; cwd: string }) {
  const dock = useDocks((s) => dockIn(s, taskId).dock);
  const hasHelp = useHelp((s) => s.shownIn.has(taskId)) && dock?.kind === 'compose';
  const kind = hasHelp ? 'help' : (dock?.kind ?? 'starting');
  return (
    <FolderContext value={cwd}>
      <EasedHeight>
        {dock?.kind === 'compose' && dock.busy && (
          <Fade>
            <Now taskId={taskId} promptComing={dock.promptComing} />
          </Fade>
        )}
      </EasedHeight>
      <EasedHeight>
        {dock?.kind === 'compose' && dock.pane && (
          <Fade className="conversation-cap-beside">
            <ModPane taskId={taskId} lines={dock.pane} />
          </Fade>
        )}
      </EasedHeight>
      <EasedHeight>
        {/* Another panel starts over: what was typed or ticked was for the last. */}
        <Fade key={dock?.kind === 'panel' ? dock.rev : kind} className="conversation-cap">
          {hasHelp ? <Help taskId={taskId} /> : <Foot taskId={taskId} cwd={cwd} dock={dock} />}
        </Fade>
      </EasedHeight>
    </FolderContext>
  );
}

function Foot({ taskId, cwd, dock }: { taskId: string; cwd: string; dock: DockState | undefined }) {
  switch (dock?.kind) {
    case undefined:
    case 'starting':
      return (
        <Standing>
          {/* Holds the keyboard until the box or a panel is there: focus that goes with it heals to them. */}
          <p {...TAKES_KEYS} tabIndex={-1} className="type-caption outline-none">
            Connecting to the session…
          </p>
        </Standing>
      );
    case 'switching':
      return <Switching taskId={taskId} />;
    case 'detached':
      return <Detached taskId={taskId} problem={dock.problem} />;
    case 'panel':
      if (dock.panel.chat) {
        const { panel } = dock;
        return <SideChat taskId={taskId} rev={dock.rev} panel={panel} chat={dock.panel.chat} />;
      }
      return <PanelView taskId={taskId} rev={dock.rev} panel={dock.panel} outcome={dock.outcome} />;
    case 'compose':
      return (
        <Composer
          taskId={taskId}
          cwd={cwd}
          busy={dock.busy}
          queued={dock.queued}
          mode={dock.mode}
        />
      );
  }
}

function Standing({ children }: { children: ReactNode }) {
  return (
    <div className="mb-4 flex flex-col items-start gap-2 rounded-xl border border-line bg-raised px-4 py-3">
      {children}
    </div>
  );
}

/** Holds the keyboard, so that no button under it is pressed by what the person was typing. */
const StandingHead = ({ children }: { children: ReactNode }) => (
  <p {...TAKES_KEYS} tabIndex={-1} className="type-heading outline-none">
    {children}
  </p>
);

/** A session that waits for its turn to end; what Claude asks until then is only in the terminal, and the turn waits for it. */
function Switching({ taskId }: { taskId: string }) {
  const isAsking = useRuntime((s) => s.taskActivity[taskId]?.state) === 'waiting';
  return (
    <Standing>
      <StandingHead>
        {isAsking
          ? 'Claude is waiting for your answer'
          : 'This session still runs for the terminal'}
      </StandingHead>
      <p className="type-caption">
        {isAsking
          ? "It asked in the terminal. Once you have answered, the task's menu brings you back."
          : "It changes over when Claude's turn ends."}
      </p>
      <div className="flex flex-wrap gap-2">
        {isAsking && (
          <Button size="sm" onClick={() => void showTerminal(taskId)}>
            Show the terminal
          </Button>
        )}
        <Button variant="secondary" size="sm" onClick={() => void switchNow(taskId)}>
          Restart it now
        </Button>
      </div>
    </Standing>
  );
}

function Detached({ taskId, problem }: { taskId: string; problem: string | null }) {
  const stopped = useRuntime((s) => s.taskActivity[taskId]?.state) === 'stopped';
  return (
    <Standing>
      <StandingHead>
        {problem
          ? "Dash couldn't open the session"
          : stopped
            ? 'The session is stopped'
            : 'Detached from the session'}
      </StandingHead>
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
function Now({ taskId, promptComing }: { taskId: string; promptComing: boolean }) {
  const activity = useRuntime((s) => s.taskActivity[taskId]);
  const thinks = useLive((s) => isThinking(liveOf(s, taskId)));
  const doing = activity?.state === 'busy' ? activity.tool?.label : undefined;
  const words = promptComing
    ? 'Claude is about to ask you something'
    : (doing ?? (thinks ? 'Thinking' : 'Working'));
  return (
    <div className="relative px-3 pb-2">
      <Marker role="status">
        <StatusDot state={promptComing ? 'needs' : 'work'} />
        <Fade key={words} className="min-w-0">
          <MarkerContent isRunning={!promptComing}>{words}…</MarkerContent>
        </Fade>
      </Marker>
    </div>
  );
}
