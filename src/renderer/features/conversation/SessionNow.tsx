import type { ToolActivity } from '@shared/activity';
import { focus } from '@renderer/state/keyboard';
import { useRuntime } from '@renderer/state/runtime';
import { Button } from '@renderer/ui/primitives';
import { StatusDot } from '@renderer/ui/components';

/** What a prompt is about; its input is JSON where the call has no one argument that says it. */
function askedAbout(tool: ToolActivity | undefined): string {
  if (tool?.toolName === 'ExitPlanMode') return 'It has a plan for you to approve.';
  if (tool?.toolName === 'AskUserQuestion') return 'It has a question for you.';
  if (!tool) return 'The terminal shows what it asks.';
  return tool.input && !tool.input.startsWith('{') ? `${tool.label}: ${tool.input}` : tool.label;
}

/**
 * What the session does now, which its transcript doesn't say: a prompt is
 * only written there once it is answered, and a reply once it is whole.
 */
export function SessionNow({ taskId }: { taskId: string }) {
  const activity = useRuntime((s) => s.taskActivity[taskId]);
  if (activity?.state === 'waiting') {
    return (
      <div className="mx-4 mb-4 flex flex-col gap-2 rounded-xl border border-line bg-raised px-4 py-3">
        <div className="flex items-center gap-2">
          <StatusDot state="needs" />
          <p className="type-heading">Claude is waiting for your answer</p>
        </div>
        <p className="type-caption line-clamp-3 wrap-anywhere">{askedAbout(activity.tool)}</p>
        <Button size="sm" className="self-start" onClick={() => void focus.to('agent')}>
          Answer in the terminal
        </Button>
      </div>
    );
  }
  if (activity?.state !== 'busy') return null;
  return (
    <div className="flex items-center gap-2 px-6 pb-4">
      <StatusDot state="work" />
      <span className="type-caption truncate">{activity.tool?.label ?? 'Working'}…</span>
    </div>
  );
}
