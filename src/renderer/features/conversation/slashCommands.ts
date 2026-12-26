import type { SlashCommand } from '@shared/slashCommands';
import { replaceToken } from '@renderer/lib';
import type { SuggestionQuery, SuggestionTrigger } from '@renderer/ui/hooks';

/*
 * The `/` menu of a message (a conversation's, or the first one of a new
 * task), as data. Claude Code runs a slash command only from the start of a
 * message (several may stack there: `/write-tests /fix-issue 123`), so the menu
 * opens only for a `/` in that leading run.
 */

/** A command's characters: a plugin's command has a colon (`/tools:deploy`). */
const NAME_CHAR = String.raw`[\w.:-]`;
const COMMAND_BEFORE_CARET = new RegExp(
  String.raw`^\s*(?:\/${NAME_CHAR}+\s+)*\/(${NAME_CHAR}*)$`,
  'u',
);
const NAME_REST = new RegExp(`${NAME_CHAR}*`, 'u');

/**
 * The slash command the caret is in, or null: a `/` that opens the text, or
 * follows only other `/commands` there, then name characters up to the caret.
 */
export function slashCommandAt(text: string, caret: number): SuggestionQuery | null {
  const m = COMMAND_BEFORE_CARET.exec(text.slice(0, caret));
  if (!m) return null;
  return { start: caret - m[1]!.length - 1, query: m[1]! };
}

const inked = (text: string) => text.toLowerCase().replace(/[:_-]/g, '');

/** Whether `query` starts `name`, or a word within it. */
const startsWord = (name: string, query: string) =>
  [...name.matchAll(/[^:_-]+/g)].some(({ index }) => inked(name.slice(index)).startsWith(query));

/**
 * The commands `query` starts by name, then those it starts a word of, then
 * those of another name: Claude Code's own rule for the ones its Enter runs. No
 * looser match is listed, as Enter would pick it over what was typed.
 */
function matching(commands: readonly SlashCommand[], typed: string): SlashCommand[] {
  const query = inked(typed);
  const rankOf = ({ name, aliases = [] }: SlashCommand) => {
    if (name.toLowerCase().startsWith(typed.toLowerCase())) return 0;
    if (inked(name).startsWith(query)) return 1;
    if (startsWord(name, query)) return 2;
    return aliases.some((alias) => inked(alias).startsWith(query)) ? 3 : 4;
  };
  const ranked = commands.map((command) => ({ command, rank: rankOf(command) }));
  return [0, 1, 2, 3].flatMap((at) =>
    ranked.flatMap(({ command, rank }) => (rank === at ? [command] : [])),
  );
}

/** `/` completion over a session's slash commands and skills, for `useSuggestionField`. */
export const SLASH: SuggestionTrigger<SlashCommand> = {
  at: slashCommandAt,
  filter: matching,
  isWhole: ({ name, aliases = [] }, query) => [name, ...aliases].includes(query),
  value: (command) => command.name,
  insert: (text, at, caret, name) =>
    replaceToken(text, { start: at.start, caret }, { sigil: '/', name, rest: NAME_REST }),
};
