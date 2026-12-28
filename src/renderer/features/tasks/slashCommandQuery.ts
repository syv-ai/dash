import type { SlashCommand } from '@shared/slashCommands';
import { rankMatches, replaceToken } from '@renderer/lib';
import type { SuggestionQuery, SuggestionTrigger } from '@renderer/ui/hooks';

/*
 * The `/` menu of the New task dialog's context prompt, as data. Claude Code
 * runs a slash command only from the start of a message (several may stack
 * there: `/write-tests /fix-issue 123`), and the context prompt opens the
 * task's first message, so the menu opens only for a `/` in that leading run.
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

/** `/` completion over the project's slash commands and skills, for `useSuggestionField`. */
export const SLASH: SuggestionTrigger<SlashCommand> = {
  at: slashCommandAt,
  filter: (commands, query) => rankMatches(commands, (command) => command.name, query),
  value: (command) => command.name,
  insert: (text, at, caret, name) =>
    replaceToken(text, { start: at.start, caret }, { sigil: '/', name, rest: NAME_REST }),
};
