import type { Panel, ShownScript } from '@shared/conversation/panel';
import { optionsOf, wordsOf, type OptionItem } from '@shared/conversation/panelItems';

/** A running task in the list of `/tasks`. A command that takes more than the line has lost its end, state and all. */
const RUNNING = /^running: (.*?)(, running)?$/;

const onOneLine = (command: string) => command.trim().split(/\s+/).join(' ');

/** The option of `/tasks`' list that opens the script running `command`; null where none is surely it. */
export function scriptIn(panel: Panel, command: string): OptionItem | null {
  const wanted = onOneLine(command);
  if (!wanted) return null;
  const runs = (item: OptionItem) => {
    const [, said = '', isWhole] = RUNNING.exec(item.label) ?? [];
    return said !== '' && (isWhole ? said === wanted : wanted.startsWith(said.replace(/…$/, '')));
  };
  return optionsOf(panel).find(runs) ?? null;
}

/** What picking a script in the list asks next: to look at it, or to stop it. */
export const viewIn = (panel: Panel): OptionItem | null =>
  optionsOf(panel).find(({ label }) => label === 'View') ?? null;

const FACT = /^(?:Status|Runtime): (.+)$/;
const COMMAND = /^Command: (.*)$/;
const OUTPUT = 'Output';
const NO_OUTPUT = 'No output yet';
const EXTENT = /^Showing \d+ lines?\b/;

/** The script a panel is about: how it stands, its command and the end of its output, each on lines of its own. Null for another panel. */
export function shownScriptIn({ items }: Pick<Panel, 'items'>): ShownScript | null {
  const lines = items.map((item) => wordsOf(item) ?? '');
  const from = lines.findIndex((line) => COMMAND.test(line));
  const to = lines.indexOf(OUTPUT, from);
  if (from < 0 || to < 0) return null;
  const last = EXTENT.test(lines.at(-1)!) ? lines.at(-1)! : null;
  const output = lines.slice(to + 1, last ? -1 : undefined).join('\n');
  return {
    facts: lines.slice(0, from).flatMap((line) => FACT.exec(line)?.[1] ?? []),
    command: [COMMAND.exec(lines[from]!)![1], ...lines.slice(from + 1, to)].join('\n'),
    output: output === '' || output === NO_OUTPUT ? null : output,
    extent: last,
  };
}
