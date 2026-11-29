import type { RefObject } from 'react';
import type { SlashCommand } from '@shared/slashCommands';
import { useResource } from '@renderer/platform';
import { type SuggestionTrigger, useSuggestionField } from '@renderer/ui/hooks';
import { slashCommands } from './resources';
import { filterSlashCommands, insertSlashCommand, slashCommandAt } from './slashCommandQuery';

const SLASH: SuggestionTrigger<SlashCommand> = {
  at: slashCommandAt,
  filter: filterSlashCommands,
  value: (command) => command.name,
  insert: insertSlashCommand,
};

/** `/` completion for the context prompt, over the project's slash commands
 *  and skills (loaded once per project). */
export function useSlashCommands({
  field,
  projectPath,
  text,
  setText,
}: {
  field: RefObject<HTMLTextAreaElement | null>;
  projectPath: string;
  text: string;
  setText: (text: string) => void;
}) {
  const commands = useResource(slashCommands, projectPath).data;
  return useSuggestionField({ field, text, setText, trigger: SLASH, source: commands });
}
