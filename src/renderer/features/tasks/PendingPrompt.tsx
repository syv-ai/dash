import { MessageSquareDashed } from 'lucide-react';
import type { Task } from '@shared/types';
import { useProjects } from '@renderer/state/projects';
import { useRuntime } from '@renderer/state/runtime';
import { TruncatedText } from '@renderer/ui/components';
import { useLasted } from '@renderer/ui/hooks';
import {
  Button,
  Fade,
  Item,
  ItemActions,
  ItemContent,
  ItemMedia,
  ItemTitle,
} from '@renderer/ui/primitives';

/** A start that goes well takes the prompt along before this. */
const STARTING_MS = 1000;

/** Under a task's pane, terminal or conversation, while no session has been given its prompt; nothing else. */
export function PendingPrompt({ task }: { task: Task }) {
  // Main has an activity for a session from when its start begins until that fails.
  const isStarting = useRuntime((s) => !!s.taskActivity[task.id]);
  const isWaiting = task.pendingPrompt !== null && !task.jobId && !isStarting;
  return isWaiting ? <Waiting taskId={task.id} prompt={task.pendingPrompt!} /> : null;
}

function Waiting({ taskId, prompt }: { taskId: string; prompt: string }) {
  if (!useLasted(STARTING_MS)) return null;
  return (
    <Fade className="shrink-0">
      <div className="border-t border-line bg-raised px-4 py-3">
        <Item>
          <ItemMedia>
            <MessageSquareDashed size={14} strokeWidth={1.8} className="text-icon" />
          </ItemMedia>
          <ItemContent>
            <ItemTitle>This prompt goes with the next start</ItemTitle>
            <div className="type-caption">
              <TruncatedText text={prompt} />
            </div>
          </ItemContent>
          <ItemActions>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void useProjects.getState().dropPendingPrompt(taskId)}
            >
              Drop it
            </Button>
          </ItemActions>
        </Item>
      </div>
    </Fade>
  );
}
