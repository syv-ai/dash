import type { Hint, HintDoes } from '@shared/conversation/panel';

/** What a hint says of a key, in Claude Code's words; where only one key may say it, that. */
const SAID: readonly { does: HintDoes; action: RegExp; chord?: string }[] = [
  { does: 'search', action: /^search$/, chord: '/' },
  { does: 'note', action: /^amend$/, chord: 'tab' },
  { does: 'edit', action: /^edit in / },
  { does: 'back', action: /^go back$/, chord: 'esc' },
  { does: 'close', action: /^(?:save and )?close$/ },
  { does: 'open', action: /^select$/, chord: 'enter' },
  { does: 'browse', action: /^browse$/ },
  { does: 'fork', action: /^fork$/ },
];

/** A hint, and what it does where Dash knows. */
export function hintOf(chord: string, action: string): Hint {
  const does = SAID.find((said) => said.action.test(action) && (said.chord ?? chord) === chord);
  return { chord, action, ...(does && { does: does.does }) };
}
