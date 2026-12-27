import { joined, typedMessage, type Message } from '@shared/message';
import { mentionedPath } from './mentions';

/** A file that goes with a message, and how the message names it. */
export interface AttachedFile {
  path: string;
  mention: string;
}

const forward = (path: string) => path.replace(/\\/g, '/');

/** A file as an `@` names it: from the task's folder where it is in there, else by its whole path. */
export function mentionOf(path: string, cwd: string): string {
  const folder = `${forward(cwd).replace(/\/$/, '')}/`;
  const inFolder = forward(path).startsWith(folder);
  return `@${mentionedPath(inFolder ? forward(path).slice(folder.length) : path)}`;
}

/** `message` with `files` after it, each as an `@`: Claude Code reads those in, a picture as a picture. */
export function withFiles(message: Message, files: readonly AttachedFile[]): Message {
  if (!files.length) return message;
  const named = typedMessage(files.map(({ mention }) => mention).join(' '));
  return message.text.trim() ? joined([message, named], '\n') : named;
}
