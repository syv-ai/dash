import type { RefObject } from 'react';
import { type SuggestionTrigger, useSuggestionField } from '@renderer/ui/hooks';
import { filterMentions, insertMention, mentionAt } from './mentions';

const MENTION: SuggestionTrigger<string> = {
  at: mentionAt,
  filter: filterMentions,
  value: (name) => name,
  insert: insertMention,
};

/** @mention completion for a controlled textarea, over the PR's people. */
export function useMentions({
  field,
  text,
  setText,
  candidates,
}: {
  field: RefObject<HTMLTextAreaElement | null>;
  text: string;
  setText: (text: string) => void;
  candidates: readonly string[] | undefined;
}) {
  return useSuggestionField({ field, text, setText, trigger: MENTION, source: candidates });
}
