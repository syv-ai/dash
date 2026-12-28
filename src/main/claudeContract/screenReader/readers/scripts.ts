import type { Panel, ShownScript } from '@shared/conversation/panel';
import { optionsOf, wordsOf, type OptionItem } from '@shared/conversation/panelItems';

/** The watch that keeps an artifact's page and the session in step. */
const WATCH = /^live updates for artifact (https:\/\/\S+)/;

/** The artifact that a task in the background only watches, by its address; null for any other task. */
export const watchedArtifact = (description: string): string | null =>
  WATCH.exec(description)?.[1] ?? null;

/** What picking a task in the list asks next: to look at it, or to stop it. */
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
