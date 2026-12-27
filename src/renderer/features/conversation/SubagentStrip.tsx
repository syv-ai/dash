import type { LiveAgent } from '@shared/conversation/live';
import { runningTime } from '@shared/time';
import { useNow } from '@renderer/platform';
import { StatusDot } from '@renderer/ui/components';
import {
  EasedHeight,
  Fade,
  TraceDescription,
  TraceDetail,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from '@renderer/ui/primitives';
import { formatTokens } from '@renderer/lib';
import { liveOf, useLive } from './liveStore';

const TICK_MS = 1000;

/** The subagents that run, under the message box as Claude Code lists them; one that ended leaves. */
export function SubagentStrip({ taskId }: { taskId: string }) {
  const agents = useLive((s) => liveOf(s, taskId).agents);
  return (
    <EasedHeight>
      {agents.length > 0 && (
        <Fade>
          <ul aria-label="Subagents" className="scrollbar-thin-hover mb-3 max-h-40 overflow-y-auto">
            {agents.map((agent) => (
              <Subagent key={agent.id} agent={agent} />
            ))}
          </ul>
        </Fade>
      )}
    </EasedHeight>
  );
}

const STATE_WORDS: Record<LiveAgent['status'], string | null> = {
  pending: 'Starting',
  running: null,
  waiting: 'Waiting for its own subagents',
  idle: 'Idle',
};

function Subagent({ agent }: { agent: LiveAgent }) {
  const { status, tokens } = agent;
  const now = useNow(TICK_MS);
  const facts = [
    STATE_WORDS[status],
    runningTime(now - agent.startedAt),
    tokens > 0 && `${formatTokens(tokens)} tokens`,
  ].filter(Boolean);
  return (
    <li>
      <TraceLine>
        <TraceIcon>
          <StatusDot
            state={status === 'idle' ? 'idle' : 'work'}
            label={STATE_WORDS[status] ?? 'Running'}
          />
        </TraceIcon>
        <TraceTitle isRunning={status === 'running'}>{agent.name ?? agent.type}</TraceTitle>
        <TraceDescription>{agent.description}</TraceDescription>
        <TraceDetail>{facts.join(' · ')}</TraceDetail>
      </TraceLine>
    </li>
  );
}
