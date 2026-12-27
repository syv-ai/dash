import { Shapes, Terminal } from 'lucide-react';
import type { Artifact } from '@shared/conversation/artifact';
import type { LiveAgent, LiveScript } from '@shared/conversation/live';
import { runningTime } from '@shared/time';
import { openLink, useNow, useResource } from '@renderer/platform';
import { StatusDot } from '@renderer/ui/components';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EasedHeight,
  Fade,
  TextLink,
  TraceAction,
  TraceDescription,
  TraceDetail,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from '@renderer/ui/primitives';
import { formatTokens, plural } from '@renderer/lib';
import { showScript } from './dockStore';
import { liveOf, useLive } from './liveStore';
import { artifacts } from './store';

const TICK_MS = 1000;

/**
 * What goes with the conversation, under the message box: the subagents and
 * scripts that run, each gone once it ends, and the artifacts made in it.
 */
export function SessionStrip({ taskId }: { taskId: string }) {
  const agents = useLive((s) => liveOf(s, taskId).agents);
  const scripts = useLive((s) => liveOf(s, taskId).scripts);
  const made = useResource(artifacts, taskId).data ?? NO_ARTIFACTS;
  const isEmpty = agents.length + scripts.length + made.length === 0;
  return (
    <EasedHeight>
      {!isEmpty && (
        <Fade>
          <div className="scrollbar-thin-hover mb-3 max-h-40 overflow-y-auto">
            {agents.length > 0 && (
              <ul aria-label="Subagents">
                {agents.map((agent) => (
                  <Subagent key={agent.id} agent={agent} />
                ))}
              </ul>
            )}
            {scripts.length > 0 && (
              <ul aria-label="Running scripts">
                {scripts.map((script) => (
                  <Script key={script.id} taskId={taskId} script={script} />
                ))}
              </ul>
            )}
            <Artifacts made={made} />
          </div>
        </Fade>
      )}
    </EasedHeight>
  );
}

const NO_ARTIFACTS: readonly Artifact[] = [];

/** A script by what it is for, or by its command; pressed, it shows its output. */
function Script({ taskId, script }: { taskId: string; script: LiveScript }) {
  const { description, command, startedAt } = script;
  const now = useNow(TICK_MS);
  const line = command.trim().split('\n')[0]!;
  return (
    <li>
      <TraceAction
        icon={<Terminal size={14} strokeWidth={1.8} />}
        title={description || line || 'Watching'}
        isRunning
        description={description && line}
        detail={startedAt === null ? 'Running' : runningTime(now - startedAt)}
        onPress={() => void showScript(taskId, command)}
      />
    </li>
  );
}

/** The artifact last made or changed, by its title, and the others in a menu: they stay as long as the conversation. */
function Artifacts({ made: [latest, ...others] }: { made: readonly Artifact[] }) {
  if (!latest) return null;
  return (
    <TraceLine>
      <TraceIcon>
        <Shapes size={14} strokeWidth={1.8} />
      </TraceIcon>
      <TraceDescription>
        <TextLink href={latest.url}>{titleOf(latest)}</TextLink>
      </TraceDescription>
      {others.length > 0 && (
        <TraceDetail>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="bare" aria-label={`${plural(others.length, 'more artifact')}`}>
                {others.length} more
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {others.map((artifact) => (
                <DropdownMenuItem key={artifact.url} onSelect={() => void openLink(artifact.url)}>
                  {titleOf(artifact)}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </TraceDetail>
      )}
    </TraceLine>
  );
}

const titleOf = ({ title }: Artifact) => title || 'Artifact';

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
