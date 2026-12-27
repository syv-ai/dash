import type { ChatTurn } from '@shared/conversation/panel';

/**
 * A side chat's turns with the ones on screen now. Claude Code shows only the
 * last of them, and drops the one before as its next is answered; here they stay.
 */
export function withTurns(held: readonly ChatTurn[], shown: readonly ChatTurn[]): ChatTurn[] {
  const [first] = shown;
  if (!first) return [...held];
  // Null while it is written: what comes then is that turn's answer.
  const from = held
    .map(
      ({ question, answer }) =>
        question === first.question && [null, first.answer].includes(answer),
    )
    .lastIndexOf(true);
  return [...held.slice(0, from < 0 ? undefined : from), ...shown];
}
