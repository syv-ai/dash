/**
 * The foot of each conversation: what main last said it is (`conversation:dock`),
 * the message being written there, and what the person does with either.
 */
import { create } from 'zustand';
import type { Dock, PanelAction } from '@shared/dock';
import { edited, joined, typedMessage, type Message, type Stretch } from '@shared/message';
import { confirm, request, toast, track } from '@renderer/platform';

/** The person going back through what they sent before. */
interface Recall {
  /** The message they had unsent, then the sent ones, newest first; each as it was left. */
  messages: readonly Message[];
  /** The one in the box. */
  at: number;
}

interface DockState {
  docks: Readonly<Record<string, Dock>>;
  /** The message each task has unsent. Dash's own: Claude Code's box holds one only as it is sent. */
  drafts: Readonly<Record<string, string>>;
  /** Which stretches of each draft were pasted. */
  pasted: Readonly<Record<string, readonly Stretch[]>>;
  /** What each task's box in Claude Code last held of the person's, which has come over here already. */
  givenBack: Readonly<Record<string, string>>;
  /** None while a task's box holds the unsent message. */
  recalls: Readonly<Record<string, Recall | undefined>>;
}

export const useDocks = create<DockState>(() => ({
  docks: {},
  drafts: {},
  pasted: {},
  givenBack: {},
  recalls: {},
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

const setRecall = (taskId: string, recall: Recall | undefined): void =>
  useDocks.setState(({ recalls }) => ({ recalls: { ...recalls, [taskId]: recall } }));

/**
 * Puts the message sent before the one in the box there (`by` 1), or the one after
 * it (-1), down to the unsent one. False where there is none. What was changed in
 * one stays while the person goes through them.
 */
export async function recall(taskId: string, by: 1 | -1): Promise<boolean> {
  if (!useDocks.getState().recalls[taskId]) {
    if (by === -1) return false;
    let past: Message[];
    try {
      past = await request('conversation:history', { taskId });
    } catch (err) {
      toast.failure('Your earlier messages were not read', err);
      return false;
    }
    // A second press meanwhile may have begun already.
    if (!useDocks.getState().recalls[taskId]) {
      if (!past.length) return false;
      setRecall(taskId, { messages: [messageOf(taskId), ...past], at: 0 });
      track('conversation_message_recalled', { from: 'history' });
    }
  }
  const { messages, at } = useDocks.getState().recalls[taskId]!;
  const next = messages[at + by];
  if (!next) return false;
  const left = messages.map((was, i) => (i === at ? messageOf(taskId) : was));
  setRecall(taskId, at + by === 0 ? undefined : { messages: left, at: at + by });
  setMessage(taskId, next);
  return true;
}

/** Takes back what is queued, into the box before what is written there. */
export function takeBack(taskId: string): Promise<boolean> {
  track('conversation_message_recalled', { from: 'queue' });
  return tell(
    'The queued messages were not taken back',
    request('conversation:takeBack', { taskId }),
  );
}

/** Send the task's draft. The box is free for the next message at once; one that was refused comes back to it. */
export async function sendDraft(taskId: string): Promise<void> {
  const message = messageOf(taskId);
  if (!message.text.trim()) return;
  setMessage(taskId, typedMessage(''));
  setRecall(taskId, undefined);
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
