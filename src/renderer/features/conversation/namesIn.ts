import type { Stretch } from '@shared/message';
import { trimEnd } from '@shared/trimChars';

/*
 * What a message calls by name, by Claude Code's own grammar: the `/commands` it
 * opens with, and the files, folders and agents after an `@`. Whether there is
 * such a command or file is not known here.
 */

export type Named = Stretch &
  (
    | { kind: 'command'; name: string }
    | { kind: 'agent'; name: string }
    /** A file or folder, and the line written after it. */
    | { kind: 'path'; path: string; line?: number }
  );

/** An MCP prompt is named with a mark after it: `/server:prompt (MCP)`. */
const COMMAND = /\s*(\/([\w.:-]+(?: \(MCP\))?))(?=\s|$)/y;
const MENTION = /(?<=^|\s)@(?:"([^"\n]+)"|([^\s"@]+))/g;
const AGENT = /^(?:agent-(.+)|(.+) \(agent\))$/;
/** A sentence's own marks after a name. */
const TRAILING = `.,;:!?)]}'’`;

function mentioned(written: string, stretch: Stretch): Named {
  const agent = AGENT.exec(written);
  if (agent) return { ...stretch, kind: 'agent', name: (agent[1] ?? agent[2])! };
  const [, path = written, line] = /^(.+?)#L(\d+)(?:-L?\d+)?$/.exec(written) ?? [];
  return { ...stretch, kind: 'path', path, line: line ? Number(line) : undefined };
}

export function namesIn(text: string): Named[] {
  const names: Named[] = [];
  COMMAND.lastIndex = 0;
  for (let m = COMMAND.exec(text); m; m = COMMAND.exec(text)) {
    const end = COMMAND.lastIndex;
    names.push({ start: end - m[1]!.length, end, kind: 'command', name: m[2]! });
  }
  for (const m of text.matchAll(MENTION)) {
    const [whole, quoted, bare] = m;
    const name = quoted ?? trimEnd(bare!, TRAILING);
    if (!name) continue;
    const end = m.index + (quoted === undefined ? name.length + 1 : whole.length);
    names.push(mentioned(name, { start: m.index, end }));
  }
  return names;
}
