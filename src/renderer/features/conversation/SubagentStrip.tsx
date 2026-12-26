import type { LiveAgent } from '@shared/live';
import { runningTime } from '@shared/time';
import { useNow } from '@renderer/platform';
import { StatusDot } from '@renderer/ui/components';
import { EasedHeight, Fade } from '@renderer/ui/primitives';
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
    <li className="flex h-6.5 min-w-0 items-center gap-2">
      <StatusDot
        state={status === 'idle' ? 'idle' : 'work'}
        label={STATE_WORDS[status] ?? 'Running'}
      />
      <span className="type-label shrink-0">{agent.name ?? agent.type}</span>
      <span className="type-caption min-w-0 flex-1 truncate">{agent.description}</span>
      <span className="type-caption shrink-0 tabular-nums">{facts.join(' · ')}</span>
    </li>
  );
}
