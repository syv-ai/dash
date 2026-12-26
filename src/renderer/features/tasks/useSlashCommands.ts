import type { RefObject } from 'react';
import { useResource } from '@renderer/platform';
import { useSuggestionField } from '@renderer/ui/hooks';
import { SLASH } from '@renderer/features/conversation';
import { slashCommands } from './resources';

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
