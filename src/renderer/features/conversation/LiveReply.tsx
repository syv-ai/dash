import { memo, useMemo } from 'react';
import type { ConversationEntry } from '@shared/conversation';
import type { LiveBlock } from '@shared/live';
import { ConversationRowView } from './ConversationRowView';
import { liveOf, rowOf, useLive } from './liveStore';

/**
 * What Claude writes, under the last row. A piece gives way to its row in the
 * very frame the row is drawn: both are read from the same `entries`.
 */
export function LiveReply({
  taskId,
  entries,
  cwd,
  isLive,
}: {
  taskId: string;
  entries: readonly ConversationEntry[];
  cwd: string;
  isLive: boolean;
}) {
  const blocks = useLive((s) => liveOf(s, taskId).blocks);
  const recorded = useMemo(() => new Set(entries.map(({ id }) => id)), [entries]);
  return blocks.map(
    (block) =>
      !(block.row && recorded.has(block.row)) && (
        <LiveRow key={block.id} block={block} taskId={taskId} cwd={cwd} isLive={isLive} />
      ),
  );
}

interface LiveRowProps {
  block: LiveBlock;
  taskId: string;
  cwd: string;
  /** What the pane says of the turn, so a call stands as it will once it is recorded. */
  isLive: boolean;
}

const LiveRow = memo(function LiveRow({ block, taskId, cwd, isLive }: LiveRowProps) {
  const row = rowOf(block);
  if (!row) return null;
  // A call that is still being written runs, whatever the session's screen says yet.
  return (
    <ConversationRowView
      row={row}
      taskId={taskId}
      cwd={cwd}
      isLive={isLive || !block.row}
      isAwake
      isGrowing
    />
  );
});
