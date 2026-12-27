import type { OptionItem } from '@shared/conversation/panelItems';
/**
 * The foot of each conversation: what main last said it is (`conversation:dock`),
 * the message being written there, and what the person does with either.
 */
import { create } from 'zustand';
import type { Dock, PanelAction, SessionVersion } from '@shared/conversation/dock';
import { edited, joined, typedMessage, type Message, type Stretch } from '@shared/message';
import { confirm, openLink, request, toast, track } from '@renderer/platform';
import { openOwnPage } from './ownPages';
import { mentionOf, withFiles, type AttachedFile } from './attachments';

/** The person going back through what they sent before. */
interface Recall {
  /** The message they had unsent, then the sent ones, newest first; each as it was left. */
  messages: readonly Message[];
  /** The one in the box. */
  at: number;
}

interface DockState {
  docks: Readonly<Record<string, Dock>>;
  /** The Claude Code each task's session runs. */
  versions: Readonly<Record<string, SessionVersion>>;
  /** The message each task has unsent. Dash's own: Claude Code's box holds one only as it is sent. */
  drafts: Readonly<Record<string, string>>;
  /** Which stretches of each draft were pasted. */
  pasted: Readonly<Record<string, readonly Stretch[]>>;
  /** What each task's box in Claude Code last held of the person's, which has come over here already. */
  givenBack: Readonly<Record<string, string>>;
  /** The files that go with each task's draft. */
  attached: Readonly<Record<string, readonly AttachedFile[]>>;
  /** None while a task's box holds the unsent message. */
  recalls: Readonly<Record<string, Recall | undefined>>;
  /** The setting whose choices were opened last in each task's open settings: the keyboard goes back to it. */
  openedSettings: Readonly<Record<string, string | undefined>>;
}

export const useDocks = create<DockState>(() => ({
  docks: {},
  versions: {},
  drafts: {},
  pasted: {},
  givenBack: {},
  attached: {},
  recalls: {},
  openedSettings: {},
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

export const noteSetting = (taskId: string, label: string | undefined): void =>
  useDocks.setState(({ openedSettings }) => ({
    openedSettings: { ...openedSettings, [taskId]: label },
  }));

/** Main's word on a dock. A message an interrupt gave back goes on in Dash's own box. */
export function takeDock(taskId: string, dock: Dock): void {
  useDocks.setState(({ docks }) => ({ docks: { ...docks, [taskId]: dock } }));
  if (dock.kind !== 'compose') return;
  noteSetting(taskId, undefined);
  const { givenBack } = useDocks.getState();
  if ((givenBack[taskId] ?? '') === dock.draft) return;
  useDocks.setState({ givenBack: { ...givenBack, [taskId]: dock.draft } });
  if (dock.draft) putBack(taskId, { text: dock.draft, pasted: dock.pasted });
}

/** Main says it with each dock: a session's version is known only once it has said it. */
export function takeVersion(taskId: string, claude: SessionVersion): void {
  if (useDocks.getState().versions[taskId]?.version === claude.version) return;
  useDocks.setState(({ versions }) => ({ versions: { ...versions, [taskId]: claude } }));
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

const attachedTo = (taskId: string): readonly AttachedFile[] =>
  useDocks.getState().attached[taskId] ?? [];

/** One picked twice goes along once. */
const setAttached = (taskId: string, files: readonly AttachedFile[]): void =>
  useDocks.setState(({ attached }) => ({
    attached: {
      ...attached,
      [taskId]: [...new Map(files.map((file) => [file.path, file])).values()],
    },
  }));

/** Has the person pick files to go with the task's draft, the dialog opening in its folder. */
export async function attachFiles(taskId: string, cwd: string): Promise<void> {
  try {
    const paths = await request('app:pickFiles', { folder: cwd });
    if (!paths.length) return;
    setAttached(taskId, [
      ...attachedTo(taskId),
      ...paths.map((path) => ({ path, mention: mentionOf(path, cwd) })),
    ]);
    track('conversation_files_attached', { count: paths.length });
  } catch (err) {
    toast.failure('No file was attached', err);
  }
}

export const detachFile = (taskId: string, path: string): void =>
  setAttached(
    taskId,
    attachedTo(taskId).filter((file) => file.path !== path),
  );

/** Send the task's draft and its files. The box is free for the next message at once; one that was refused comes back to it. */
export async function sendDraft(taskId: string): Promise<void> {
  const written = messageOf(taskId);
  const files = attachedTo(taskId);
  if (!written.text.trim() && !files.length) return;
  if (!files.length && openOwnPage(taskId, written.text))
    return setMessage(taskId, typedMessage(''));
  const message = withFiles(written, files);
  setMessage(taskId, typedMessage(''));
  setAttached(taskId, []);
  setRecall(taskId, undefined);
  const sent = await tell(
    'The message was not sent',
    request('conversation:send', { taskId, ...message }),
  );
  if (sent) return;
  putBack(taskId, written);
  setAttached(taskId, [...files, ...attachedTo(taskId)]);
}

export const actOn = (taskId: string, rev: number, action: PanelAction): Promise<boolean> =>
  tell('Not answered', request('conversation:act', { taskId, rev, action }));

/** Opens what the open panel's `option` copies the link of. Only then does Claude Code say the link. */
export async function openCopied(taskId: string, { key, label }: OptionItem): Promise<boolean> {
  const panelNow = () => {
    const dock = useDocks.getState().docks[taskId];
    return dock?.kind === 'panel' ? dock : null;
  };
  const rev = panelNow()?.rev;
  if (rev === undefined || !(await actOn(taskId, rev, { do: 'pick', keys: [key], label }))) {
    return false;
  }
  const link = panelNow()?.panel.copied;
  if (link) await openLink(link);
  else toast.failure('Not opened', new Error('Claude Code did not say the link.'));
  return !!link;
}

/** Opens the panel of what runs in the background, by a script's command or what a subagent is for. */
export const showRunning = (taskId: string, words: string): Promise<boolean> =>
  tell('It was not opened', request('conversation:showRunning', { taskId, words }));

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
