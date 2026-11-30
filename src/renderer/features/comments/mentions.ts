import type { PrReview } from '@shared/types';
import { rankMatches, replaceToken } from '@renderer/lib';
import type { SuggestionQuery, SuggestionTrigger } from '@renderer/ui/hooks';

/*
 * @mentions in the reply composer, as data: who can be tagged, which `@…`
 * the caret is in, and the text once a name is picked. Pure, so the rules
 * are tested without a DOM. Mentions are plain `@name` text: GitHub links
 * `@login` itself; ADO's `@<GUID>` form isn't written (PR-review log D196).
 */

/** Placeholder authors that aren't people to tag. */
const NOBODY = new Set(['ghost', 'Unknown', '']);

/** The PR's participants, each once: author, reviewers, assignees, then commenters in the
 *  order they spoke. */
export function mentionCandidates(
  review: Pick<PrReview, 'author' | 'reviewers' | 'assignees' | 'threads' | 'conversation'>,
): string[] {
  const names = [
    review.author,
    ...review.reviewers.map((r) => r.name),
    ...review.assignees,
    ...review.threads.flatMap((t) => t.comments.map((c) => c.author)),
    ...review.conversation.map((c) => c.author),
  ];
  return [...new Set(names.filter((n) => !NOBODY.has(n)))];
}

/** A name's characters but `.`: letters and digits in any script, `-` and `_`
 *  (not `@`, so the caret inside `@ann@example.com` keeps the address). */
const NAME_CHAR = String.raw`[\p{L}\p{M}\p{N}_-]`;
const MENTION_BEFORE_CARET = new RegExp(String.raw`(^|[\s([{])@((?:${NAME_CHAR}|\.)*)$`, 'u');
/** The rest of a name after the caret: a `.` only inside it, so a full stop after it stays. */
const NAME_REST = new RegExp(String.raw`(?:${NAME_CHAR}|\.(?=${NAME_CHAR}))*`, 'u');

/**
 * The mention the caret is in, or null: an `@` at the text's start or after
 * a space or opening bracket (so `a@b.c` isn't one), then name characters
 * up to the caret.
 */
export function mentionAt(text: string, caret: number): SuggestionQuery | null {
  const m = MENTION_BEFORE_CARET.exec(text.slice(0, caret));
  if (!m) return null;
  return { start: caret - m[2]!.length - 1, query: m[2]! };
}

/** `@` completion over a PR's people, for `useSuggestionField`. */
export const MENTION: SuggestionTrigger<string> = {
  at: mentionAt,
  filter: (people, query) => rankMatches(people, (name) => name, query),
  value: (name) => name,
  insert: (text, at, caret, name) =>
    replaceToken(text, { start: at.start, caret }, { sigil: '@', name, rest: NAME_REST }),
};
