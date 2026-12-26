/**
 * The foot of each conversation: what main last said it is (`conversation:dock`),
 * the message being written there, and what the person does with either.
 */
import { create } from 'zustand';
import type { Dock, PanelAction } from '@shared/dock';
import { edited, joined, typedMessage, type Message, type Stretch } from '@shared/message';
import { confirm, request, toast } from '@renderer/platform';

interface DockState {
  docks: Readonly<Record<string, Dock>>;
  /** The message each task has unsent. Dash's own: Claude Code's box holds one only as it is sent. */
  drafts: Readonly<Record<string, string>>;
  /** Which stretches of each draft were pasted. */
  pasted: Readonly<Record<string, readonly Stretch[]>>;
  /** What each task's box in Claude Code last held of the person's, which has come over here already. */
  givenBack: Readonly<Record<string, string>>;
}

export const useDocks = create<DockState>(() => ({
  docks: {},
  drafts: {},
  pasted: {},
  givenBack: {},
}));

export const draftOf = (taskId: string): string => useDocks.getState().drafts[taskId] ?? '';

const messageOf = (taskId: string): Message => ({
  text: draftOf(taskId),
  pasted: useDocks.getState().pasted[taskId] ?? [],
});

const setMessage = (taskId: string, message: Message): void =>
  useDocks.setState(({ drafts, pasted }) => ({
    drafts: { ...drafts, [taskId]: message.text },
    pasted: { ...pasted, [taskId]: message.pasted },
  }));

/** Changes the task's draft. `inserted` is how what is new in it came there, which Claude is told of a paste. */
export const setDraft = (
  taskId: string,
  text: string,
  inserted: 'typed' | 'pasted' | Stretch = 'typed',
): void => setMessage(taskId, edited(messageOf(taskId), text, inserted));

/** Puts a message back in the box, before what was written there since. */
function putBack(taskId: string, message: Message): void {
  const since = messageOf(taskId);
  setMessage(taskId, since.text ? joined([message, since], '\n') : message);
}

/** Quotes text in the message being written, after what stands there, its answer to go under it. The person didn't write it, so it counts as pasted. */
export function quoteInDraft(taskId: string, text: string): void {
  const quote = text
    .trim()
    .split(/\r?\n/)
    .map((line) => `> ${line}`.trimEnd())
    .join('\n');
  const since = draftOf(taskId).trimEnd();
  setDraft(taskId, `${since && `${since}\n\n`}${quote}\n\n`, 'pasted');
}

/** Main's word on a dock. A message an interrupt gave back goes on in Dash's own box. */
export function takeDock(taskId: string, dock: Dock): void {
  useDocks.setState(({ docks }) => ({ docks: { ...docks, [taskId]: dock } }));
  if (dock.kind !== 'compose') return;
  const { givenBack } = useDocks.getState();
  if ((givenBack[taskId] ?? '') === dock.draft) return;
  useDocks.setState({ givenBack: { ...givenBack, [taskId]: dock.draft } });
  if (dock.draft) putBack(taskId, { text: dock.draft, pasted: dock.pasted });
}

/** Runs an input; what the session refused shows as a toast. False when it was. */
async function tell(title: string, input: Promise<unknown>): Promise<boolean> {
  try {
    await input;
    return true;
  } catch (err) {
    toast.failure(title, err);
    return false;
  }
}

/** Send the task's draft. The box is free for the next message at once; one that was refused comes back to it. */
export async function sendDraft(taskId: string): Promise<void> {
  const message = messageOf(taskId);
  if (!message.text.trim()) return;
  setMessage(taskId, typedMessage(''));
  const sent = await tell(
    'The message was not sent',
    request('conversation:send', { taskId, ...message }),
  );
  if (!sent) putBack(taskId, message);
}

export const actOn = (taskId: string, rev: number, action: PanelAction): Promise<boolean> =>
  tell('Not answered', request('conversation:act', { taskId, rev, action }));

export const interrupt = (taskId: string): Promise<boolean> =>
  tell('Not stopped', request('conversation:interrupt', { taskId }));

export const cycleMode = (taskId: string): Promise<boolean> =>
  tell('The mode was not changed', request('conversation:cycleMode', { taskId }));

export const reopen = (taskId: string): Promise<boolean> =>
  tell('The session was not attached', request('conversation:reopen', { taskId }));

/** Bring a session over now, its turn cut off, rather than when the turn ends. */
export async function switchNow(taskId: string): Promise<void> {
  const agreed = await confirm({
    title: 'Restart the session now?',
    message:
      'Claude is in the middle of a turn, which a restart cuts off. The session resumes the same conversation.',
    confirmLabel: 'Restart session',
  });
  if (!agreed) return;
  if (await tell('The session was not restarted', request('pty:restartSession', taskId))) {
    await reopen(taskId);
  }
}
