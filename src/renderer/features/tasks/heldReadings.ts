import { onSelect } from '@renderer/platform';
import { levelReading } from '@renderer/state/accounts';
import { useRuntime } from '@renderer/state/runtime';

/**
 * Read what a task is held to again as its session's state moves: its first
 * message is what makes a conversation, and main announces none of those.
 */
export function followConversations(): () => void {
  return onSelect(
    useRuntime,
    (s) => s.taskActivity,
    (now, before) =>
      levelReading.invalidate(
        ({ place }) => place.scope === 'task' && now[place.id]?.state !== before?.[place.id]?.state,
      ),
  );
}
