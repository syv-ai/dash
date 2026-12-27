import type { SlashCommand } from '@shared/slashCommands';
import { replaceToken } from '@renderer/lib';
import type { SuggestionQuery, SuggestionTrigger } from '@renderer/ui/hooks';

/*
 * The `/` menu of a message (a conversation's, or the first one of a new
 * task), as data, by the rules of Claude Code's own. The `/` that opens a
 * message runs a command, so its list finds one in every way and has the best
 * match by name ready for Enter. A later `/` only names one, so its list is a
 * hint: the names it starts, once a letter is typed, and none of them ready.
 */

/** A command's characters: a plugin's command has a colon (`/tools:deploy`). */
const NAME_CHAR = String.raw`[\w.:-]`;
const COMMAND_BEFORE_CARET = new RegExp(String.raw`(?:^|\s)\/(${NAME_CHAR}*)$`, 'u');
const NAME_REST = new RegExp(`${NAME_CHAR}*`, 'u');

/** The slash command the caret is in, or null: a `/` at the text's start or after a space, then name characters up to the caret. */
export function slashCommandAt(text: string, caret: number): SuggestionQuery | null {
  const m = COMMAND_BEFORE_CARET.exec(text.slice(0, caret));
  if (!m) return null;
  const query = m[1]!;
  const start = caret - query.length - 1;
  return start > 0 && !query ? null : { start, query };
}

const inked = (text: string) => text.toLowerCase().replace(/[:_-]/g, '');

/** Whether `query` starts `name`, or a word within it. */
const startsWord = (name: string, query: string) =>
  [...name.matchAll(/[^:_-]+/g)].some(({ index }) => inked(name.slice(index)).startsWith(query));

const goesBy = ({ name, aliases = [] }: SlashCommand, typed: string) =>
  [name, ...aliases].includes(typed);

/** How well `typed` finds a command, best first. */
const RANKS: readonly ((command: SlashCommand, typed: string) => boolean)[] = [
  goesBy,
  ({ name }, typed) => name.toLowerCase().startsWith(typed.toLowerCase()),
  ({ name }, typed) => inked(name).startsWith(inked(typed)),
  ({ name }, typed) => startsWord(name, inked(typed)),
  ({ aliases = [] }, typed) => aliases.some((alias) => inked(alias).startsWith(inked(typed))),
  ({ name }, typed) => inked(name).includes(inked(typed)),
  ({ description }, typed) =>
    description.split(/[^\p{L}\p{N}]+/u).some((word) => inked(word).startsWith(inked(typed))),
];
/** The ranks that find it by a name it goes by: the ones Claude Code's Enter runs. */
const BY_NAME = 5;

const rankOf = (command: SlashCommand, typed: string) =>
  RANKS.findIndex((finds) => finds(command, typed));

function matching(commands: readonly SlashCommand[], typed: string, start: number): SlashCommand[] {
  const ranked = commands.map((command) => ({ command, rank: rankOf(command, typed) }));
  const ranks = start === 0 ? RANKS : RANKS.slice(0, 2);
  return ranks.flatMap((_, at) =>
    ranked.flatMap(({ command, rank }) => (rank === at ? [command] : [])),
  );
}

/** `/` completion over a session's slash commands and skills, for `useSuggestionField`. */
export const SLASH: SuggestionTrigger<SlashCommand> = {
  at: slashCommandAt,
  filter: matching,
  leads: (command, { start, query }) => start === 0 && rankOf(command, query) < BY_NAME,
  isWhole: goesBy,
  value: (command) => command.name,
  insert: (text, at, caret, name) =>
    replaceToken(text, { start: at.start, caret }, { sigil: '/', name, rest: NAME_REST }),
};
