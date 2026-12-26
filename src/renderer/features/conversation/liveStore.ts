/**
 * What each watched task's session does right now, as main passes it on
 * (`conversation:live`): the reply Claude is writing and the subagents that run.
 */
import { create } from 'zustand';
import { callTitle, shellCommand, textArgumentsSoFar } from '@shared/callTitle';
import { cutText, type ConversationRow } from '@shared/conversation';
import { NOTHING_LIVE, takeUpdate, type Live, type LiveBlock, type LiveUpdate } from '@shared/live';

export const useLive = create<Readonly<Record<string, Live>>>(() => ({}));

export const liveOf = (all: Readonly<Record<string, Live>>, taskId: string): Live =>
  all[taskId] ?? NOTHING_LIVE;

/** Main sends every update of a watched task in order, the first with all of it, so none is ever missed here. */
export function takeLive(taskId: string, update: LiveUpdate): void {
  const live = takeUpdate(liveOf(useLive.getState(), taskId), update);
  if (live) useLive.setState({ [taskId]: live });
}

/** Main no longer says: what is held would stand still. */
export const dropLive = (taskId: string): void => useLive.setState({ [taskId]: NOTHING_LIVE });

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
    return text.trim() ? { ...row, kind: 'claude', text: cutText(text) } : null;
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
