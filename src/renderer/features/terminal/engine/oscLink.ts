import type { IBuffer, IBufferRange } from '@xterm/xterm';
import { confirm, ipc } from '@renderer/platform';

/*
 * A link a program prints with OSC 8 shows one text and opens another URL
 * (xterm passes only http and https on). One whose text is its URL opens at
 * once, as a plain URL the terminal finds does; one whose text says something
 * else asks first, showing where it really goes, as xterm's own handler asks
 * (D127): the text alone could pass a phishing URL off as another.
 */

const bare = (s: string) =>
  s
    .trim()
    .replace(/^[a-z][a-z\d+.-]*:\/\//i, '')
    .replace(/\/$/, '');

/** The link's text is its URL, or the URL without its scheme (a trailing
 *  slash aside): nothing about where it goes is hidden. */
export function linkTextIsTarget(text: string, uri: string): boolean {
  return bare(text) !== '' && bare(text) === bare(uri);
}

/** The text a link covers on its line: xterm's range is 1-based, both ends in. */
export function linkText(buffer: IBuffer, range: IBufferRange): string {
  const line = buffer.getLine(range.start.y - 1);
  return line?.translateToString(true, range.start.x - 1, range.end.x) ?? '';
}

/** Open an OSC 8 link, asking first when its text isn't its URL. */
export async function openOscLink(text: string, uri: string): Promise<void> {
  const open =
    linkTextIsTarget(text, uri) ||
    (await confirm({
      title: 'Open this link?',
      message: `Its text reads “${text.trim()}”, but it opens ${uri}`,
      confirmLabel: 'Open link',
    }));
  if (open) void ipc().openExternal(uri);
}
