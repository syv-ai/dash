/**
 * The message being written to each task's session, and what the person does with
 * it. Dash's own: Claude Code's box holds one only as it is sent.
 */
import { create } from 'zustand';
import { withoutControlChars } from '@shared/controlText';
import { edited, joined, typedMessage, type Message, type Stretch } from '@shared/message';
import { ipc, request, toast, track } from '@renderer/platform';
import { mentionOf, withFiles, type AttachedFile } from './attachments';
import { openOwnPage } from './ownPages';
import { tell } from './tell';

/** The person going back through what they sent before. */
interface Recall {
  /** The message they had unsent, then the sent ones, newest first; each as it was left. */
  messages: readonly Message[];
  /** The one in the box. */
  at: number;
}

interface Draft {
  message: Message;
  /** The files that go with it. */
  files: readonly AttachedFile[];
  /** None while the box holds the unsent message. */
  recall?: Recall;
  /** What the box in Claude Code last held of the person's, which has come over here already. */
  givenBack: string;
}

const BLANK: Draft = Object.freeze({ message: typedMessage(''), files: [], givenBack: '' });

type Drafts = Readonly<Record<string, Draft>>;

export const useDrafts = create<Drafts>(() => ({}));

export const draftIn = (all: Drafts, taskId: string): Draft => all[taskId] ?? BLANK;

const now = (taskId: string): Draft => draftIn(useDrafts.getState(), taskId);

const change = (taskId: string, to: Partial<Draft>): void =>
  useDrafts.setState({ [taskId]: { ...now(taskId), ...to } });

/** The text of the task's draft. */
export const draftOf = (taskId: string): string => now(taskId).message.text;

/** Changes the task's draft. `inserted` is how what is new in it came there, which Claude is told of a paste. */
export const setDraft = (
  taskId: string,
  text: string,
  inserted: 'typed' | 'pasted' | Stretch = 'typed',
): void => change(taskId, { message: edited(now(taskId).message, text, inserted) });

/** `before` with `text` after it, on a line of its own unless `before` ends in room for it. */
const followed = (before: string, text: string): string =>
  `${before}${before && !/\s$/.test(before) ? '\n' : ''}${withoutControlChars(text)}`;

/** Puts text that isn't the person's writing after what stands in the task's draft, as pasted. */
export function addToDraft(taskId: string, text: string): void {
  setDraft(taskId, followed(draftOf(taskId), text), 'pasted');
}

/** The last draft a page put in a box: what stood there before, and with it. */
let fromPage: { taskId: string; page: string; before: string; after: string } | null = null;

/**
 * As `addToDraft`, for a page in the conversation. The page may draft again and
 * again while the person is in it, so its next draft takes the place of its last
 * one, until the box holds anything else. Returns whether it took no place.
 */
export function draftFromPage(taskId: string, page: string, text: string): boolean {
  const last = fromPage;
  const now = draftOf(taskId);
  const replaces = last?.taskId === taskId && last.page === page && last.after === now;
  const before = replaces ? last.before : now;
  const after = followed(before, text);
  setDraft(taskId, after, 'pasted');
  fromPage = { taskId, page, before, after };
  return !replaces;
}

/** A message back in the box, before what was written there `since`. */
const putBack = (message: Message, since: Message): Message =>
  since.text ? joined([message, since], '\n') : message;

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

/** Takes over what stands in Claude Code's own box, once: it says the same with each dock. */
export function takeGivenBack(taskId: string, given: Message): void {
  const { message, givenBack } = now(taskId);
  if (givenBack === given.text) return;
  change(taskId, {
    givenBack: given.text,
    message: given.text ? putBack(given, message) : message,
  });
}

/**
 * Puts the message sent before the one in the box there (`by` 1), or the one after
 * it (-1), down to the unsent one. False where there is none. What was changed in
 * one stays while the person goes through them.
 */
export async function recall(taskId: string, by: 1 | -1): Promise<boolean> {
  let past: Message[] = [];
  if (!now(taskId).recall) {
    if (by === -1) return false;
    try {
      past = await request('conversation:history', { taskId });
    } catch (err) {
      toast.failure('Your earlier messages were not read', err);
      return false;
    }
  }
  const { message, recall: begun } = now(taskId);
  // A second press while the list was read may have begun already.
  const { messages, at } = begun ?? { messages: [message, ...past], at: 0 };
  const next = messages[at + by];
  if (!next) return false;
  const left = messages.map((was, i) => (i === at ? message : was));
  change(taskId, {
    message: next,
    recall: at + by === 0 ? undefined : { messages: left, at: at + by },
  });
  if (!begun) track('conversation_message_recalled', { from: 'history' });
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

/** One picked twice goes along once. */
const onceEach = (files: readonly AttachedFile[]): AttachedFile[] => [
  ...new Map(files.map((file) => [file.path, file])).values(),
];

function attach(taskId: string, cwd: string, paths: readonly string[]): void {
  if (!paths.length) return;
  const added = paths.map((path) => ({ path, mention: mentionOf(path, cwd) }));
  change(taskId, { files: onceEach([...now(taskId).files, ...added]) });
  track('conversation_files_attached', { count: paths.length });
}

/** Has the person pick files to go with the task's draft, the dialog opening in its folder. */
export async function attachFiles(taskId: string, cwd: string): Promise<void> {
  try {
    attach(taskId, cwd, await request('app:pickFiles', { folder: cwd }));
  } catch (err) {
    toast.failure('No file was attached', err);
  }
}

/** The paths of `files`, but for what is no file on this computer: a picture dragged off a page. */
const pathsOf = (files: Iterable<File>): string[] =>
  [...files].map((file) => ipc().getPathForFile(file)).filter((path) => path !== '');

/** Has dropped files go with the task's draft. */
export function attachDropped(taskId: string, cwd: string, files: Iterable<File>): void {
  const paths = pathsOf(files);
  if (paths.length) attach(taskId, cwd, paths);
  else {
    toast.error('Nothing was attached', {
      description: 'That is not a file on this computer. Copy the picture and paste it instead.',
    });
  }
}

/** Has what was pasted go with the task's draft where it is files or a picture; false for a paste of text, which is the box's. */
export function attachPasted(taskId: string, cwd: string, pasted: DataTransfer): boolean {
  const paths = pathsOf(pasted.files);
  // Before the text: a file copied in Finder brings its name as that.
  if (paths.length) attach(taskId, cwd, paths);
  else if (pasted.getData('text/plain')) return false;
  else if ([...pasted.files].some(({ type }) => type.startsWith('image/'))) {
    void attachPicture(taskId, cwd);
  } else return false;
  return true;
}

/** A pasted picture has no file, and Claude Code reads in only what has: main writes it to one. */
async function attachPicture(taskId: string, cwd: string): Promise<void> {
  try {
    const path = await request('app:clipboardSaveImage');
    if (path) attach(taskId, cwd, [path]);
    else
      toast.error('The picture was not attached', {
        description: 'Save it, and attach it with +.',
      });
  } catch (err) {
    toast.failure('The picture was not attached', err);
  }
}

export const detachFile = (taskId: string, path: string): void =>
  change(taskId, { files: now(taskId).files.filter((file) => file.path !== path) });

/** Send the task's draft and its files. The box is free for the next message at once; one that was refused comes back to it. */
export async function sendDraft(taskId: string): Promise<void> {
  const { message, files } = now(taskId);
  if (!message.text.trim() && !files.length) return;
  if (!files.length && openOwnPage(taskId, message.text)) {
    return change(taskId, { message: BLANK.message });
  }
  change(taskId, { message: BLANK.message, files: BLANK.files, recall: undefined });
  const sent = await tell(
    'The message was not sent',
    request('conversation:send', { taskId, ...withFiles(message, files) }),
  );
  if (sent) return;
  const since = now(taskId);
  change(taskId, {
    message: putBack(message, since.message),
    files: onceEach([...files, ...since.files]),
  });
}
