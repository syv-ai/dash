import { memo, useMemo, useState } from 'react';
import { shallow } from 'zustand/shallow';
import type { ConversationEntry, ConversationRow } from '@shared/conversation/transcript';
import { Marker, MarkerContent, MessageScrollerItem } from '@renderer/ui/primitives';
import { ConversationRowView } from './ConversationRowView';
import { FoldsContext } from './RowFold';
import { liveOf, rowOf, useLive, type LiveOutline } from './liveStore';

interface RowsProps {
  taskId: string;
  cwd: string;
  /** The entries `rows` are of. */
  entries: readonly ConversationEntry[];
  rows: readonly ConversationRow[];
  /** The first of `rows` that is drawn, by its place. */
  from: number;
  /** The day named over a row, by the row's id. */
  days: ReadonlyMap<string, string>;
  isLive: boolean;
  isAwake: boolean;
}

/**
 * The recorded row a block became. It is in the block's own entry, but for a
 * reply an interrupt cut short: that is recorded under an id nobody hears, just
 * before the note the block names.
 */
function recordOf(
  block: LiveOutline,
  rows: readonly ConversationRow[],
  taken: (id: string) => boolean,
): ConversationRow | undefined {
  if (block.kind === 'tool') {
    return rows.find((row) => row.kind === 'tool' && row.callId === block.callId);
  }
  const from = rows.findIndex(({ id }) => id.startsWith(`${block.row}:`));
  return rows
    .slice(0, from + 1)
    .filter((row) => row.kind === 'claude' && !taken(row.id))
    .at(-1);
}

/**
 * The rows, and under them what Claude is writing. A piece of that stays the
 * same row once it is recorded: the element, what is selected or unfolded in it
 * and its place in the scroller are kept, and only what it draws from changes,
 * in the very frame its entry is read.
 */
export function ConversationRows({ rows, from, entries, days, ...session }: RowsProps) {
  const { taskId } = session;
  const outline = useLive((s) => liveOf(s, taskId).outline);
  const recorded = useMemo(() => new Set(entries.map(({ id }) => id)), [entries]);
  const isRecorded = ({ row }: LiveOutline) => row !== null && recorded.has(row);

  /** The keys of the rows that were live, by their recorded ids. */
  const [keys, setKeys] = useState<ReadonlyMap<string, string>>(new Map());
  const known = new Set(keys.values());
  const became = new Map<string, string>();
  for (const block of outline) {
    if (!block.isDrawn || known.has(block.key) || !isRecorded(block)) continue;
    const row = recordOf(block, rows, (id) => keys.has(id) || became.has(id));
    if (row && !keys.has(row.id)) became.set(row.id, block.key);
  }
  // Set while rendering, React's own way for state that follows a prop: a row must never be drawn under two keys.
  if (became.size > 0) setKeys(new Map([...keys, ...became]));

  /** The last row there was as the view opened: one after it is new, one before it only read later. */
  const [opened, setOpened] = useState(() => rows.at(-1)?.id);
  const openedAt = rows.findIndex(({ id }) => id === opened);
  // Taken back by a rewind, or another session's: what is there now is what it opens with.
  if (opened !== undefined && openedAt < 0) setOpened(rows.at(-1)?.id);
  /** Rows drawn above the others have been there all along, those that came since it opened too. */
  const [top, setTop] = useState(from);
  if (top !== from) {
    setTop(from);
    if (from < top) setOpened(rows.at(-1)?.id);
  }

  /** What the person has open, for as long as the conversation is on screen. */
  const [open] = useState(() => new Set<string>());

  // One list: React keeps an element only under the same key of the same list.
  return [
    ...rows.slice(from).map((row, i) => {
      const key = keys.get(row.id) ?? row.id;
      return (
        <Row
          key={key}
          id={key}
          row={row}
          day={days.get(row.id)}
          isNew={from + i > openedAt}
          open={open}
          {...session}
        />
      );
    }),
    ...outline
      .filter((block) => block.isDrawn && !isRecorded(block))
      .map((block) => (
        <Row key={block.key} id={block.key} block={block} isNew open={open} {...session} />
      )),
  ];
}

interface RowProps extends Pick<RowsProps, 'taskId' | 'cwd' | 'isLive' | 'isAwake'> {
  id: string;
  /** Null while it is only live, as `block` then is not. */
  row?: ConversationRow;
  block?: LiveOutline;
  day?: string;
  /** It came while the conversation was on screen, so it fades in. */
  isNew: boolean;
  open: Set<string>;
}

/** Each recorded line has every row made anew from the same entries: one that says the same is not drawn again. */
const isSameRow = ({ row: was, ...a }: RowProps, { row, ...b }: RowProps) =>
  shallow(a, b) && shallow(was, row);

const Row = memo(function Row({
  id,
  row: recorded,
  block,
  day,
  isNew,
  open,
  taskId,
  cwd,
  isLive,
  isAwake,
}: RowProps) {
  const written = useLive((s) => block && liveOf(s, taskId).blocks.find((b) => b.id === block.id));
  // The session's screen says that a turn runs a moment after the turn's first call is written, or
  // even recorded: until it has, that call's turn is yet to be seen, not over.
  const [awaitsTurn, setAwaitsTurn] = useState(!!block && !isLive);
  if (awaitsTurn && isLive) setAwaitsTurn(false);
  const folds = useMemo(() => ({ row: id, open }), [id, open]);
  const row = recorded ?? (written && rowOf(written));
  if (!row) return null;
  return (
    <MessageScrollerItem messageId={id} data-row={row.kind} data-day={day} isNew={isNew}>
      {day && (
        <div className="pb-5">
          <Marker variant="separator">
            <MarkerContent>{day}</MarkerContent>
          </Marker>
        </div>
      )}
      <FoldsContext value={folds}>
        <ConversationRowView
          row={row}
          taskId={taskId}
          cwd={cwd}
          // A call that is still being written runs, whatever the screen says.
          isLive={isLive || (!!block && !block.row) || (awaitsTurn && isAwake)}
          isAwake={isAwake || !!block}
          isGrowing={!!block}
        />
      </FoldsContext>
    </MessageScrollerItem>
  );
}, isSameRow);
