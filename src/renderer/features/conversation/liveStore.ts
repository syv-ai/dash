/**
 * What each watched task's session does right now, as main passes it on
 * (`conversation:live`): the reply Claude is writing and the subagents that run.
 */
import { create } from 'zustand';
import { callTitle, shellCommand, textArgumentsSoFar } from '@shared/conversation/callTitle';
import { cutText, type ConversationRow } from '@shared/conversation/transcript';
import { cutReply } from '@shared/conversation/widgets';
import { replaceEqualDeep } from '@renderer/lib';
import {
  NOTHING_LIVE,
  takeUpdate,
  type Live,
  type LiveBlock,
  type LiveUpdate,
} from '@shared/conversation/live';

/** A block but for its text: what a list of them goes by, the same while one is written on. */
export type LiveOutline = Omit<LiveBlock, 'text'> & {
  /** Its own for good: a block's id is counted anew when its session starts again. */
  key: string;
  /** It has something to draw. */
  isDrawn: boolean;
};

interface LiveView extends Live {
  outline: readonly LiveOutline[];
  /** How many times the ids have started over, and the highest since. */
  run: number;
  lastId: number;
}

const NOTHING: LiveView = { ...NOTHING_LIVE, outline: [], run: 0, lastId: 0 };

export const useLive = create<Readonly<Record<string, LiveView>>>(() => ({}));

export const liveOf = (all: Readonly<Record<string, LiveView>>, taskId: string): LiveView =>
  all[taskId] ?? NOTHING;

function viewOf(before: LiveView, live: Live): LiveView {
  const known = new Set(before.blocks.map(({ id }) => id));
  const isAnew = live.blocks.some(({ id }) => !known.has(id) && id <= before.lastId);
  const run = before.run + (isAnew ? 1 : 0);
  const lastId = Math.max(isAnew ? 0 : before.lastId, ...live.blocks.map(({ id }) => id));
  const outline = live.blocks.map(({ text, ...block }) => ({
    ...block,
    key: `live:${run}:${block.id}`,
    isDrawn: block.kind === 'tool' || (block.kind === 'text' && !!text.trim()),
  }));
  return { ...live, run, lastId, outline: replaceEqualDeep(before.outline, outline) };
}

/** Main sends every update of a watched task in order, the first with all of it, so none is ever missed here. */
export function takeLive(taskId: string, update: LiveUpdate): void {
  const before = liveOf(useLive.getState(), taskId);
  const live = takeUpdate(before, update);
  if (live) useLive.setState({ [taskId]: viewOf(before, live) });
}

/** Main no longer says: what is held would stand still. */
export const dropLive = (taskId: string): void => useLive.setState({ [taskId]: NOTHING });

/** Whether Claude is thinking at this moment, which no row shows. */
export const isThinking = ({ blocks }: Live): boolean => blocks.at(-1)?.kind === 'thinking';

/**
 * A block as the row it will be, or null for one with nothing to draw. Its id is
 * another with each piece of text, and its time now, which the transcript puts
 * on it once it is whole.
 */
export function rowOf({ id, kind, name, callId, text }: LiveBlock): ConversationRow | null {
  const row = { id: `live:${id}:${text.length}`, at: Date.now() };
  if (kind === 'text') {
    return text.trim() ? { ...row, kind: 'claude', text: cutReply(text) } : null;
  }
  if (kind !== 'tool') return null;
  const given = textArgumentsSoFar(text);
  const command = shellCommand(name ?? '', given);
  return {
    ...row,
    kind: 'tool',
    callId: callId ?? '',
    name: name ?? '',
    input: {
      title: callTitle(given),
      command: command === undefined ? null : cutText(command),
      text: cutText(''),
    },
    result: null,
    isOver: false,
    task: null,
  };
}
