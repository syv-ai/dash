import { joined, typedMessage, type Message } from '@shared/message';
import { PLACEHOLDER_START } from '@main/claudeContract/placeholders';
import { showsMessage } from './sessionInput';

/** Messages kept to put back in place of their placeholders: more than are ever queued at once. */
const SENT_KEPT = 20;

/** What the person sent, to put back in their own words when Claude Code gives it back in its box: a long paste is a placeholder there. */
export class SentMessages {
  /** The latest last. */
  private sent: readonly Message[] = [];
  /** An interrupt may give the message back, and what is queued can be taken back, in Claude Code's box; whatever else is in there isn't the person's. */
  private mayGiveBack = false;

  /** Keeps `message` as it is sent; what is in the box from then on was not given back. */
  keep(message: Message): void {
    this.mayGiveBack = false;
    this.sent = [...this.sent, message].slice(-SENT_KEPT);
  }

  /** From now on what is in the box may be something given back. */
  expectBack(): void {
    this.mayGiveBack = true;
  }

  /** What a box that holds `draft` gives back: the message it shows, or several that were queued; an empty one for nothing. */
  givenBack(draft: string): Message {
    if (!this.mayGiveBack || !draft) return typedMessage('');
    const { sent } = this;
    for (let end = sent.length; end > 0; end--) {
      for (let start = end - 1; start >= 0; start--) {
        const message = joined(sent.slice(start, end), '\n');
        if (showsMessage(draft, message, { isCounted: true })) return message;
      }
    }
    const last = PLACEHOLDER_START.test(draft) ? sent.at(-1) : undefined;
    // Not one of Dash's, so nothing says it was typed.
    return last ?? { text: draft, pasted: [{ start: 0, end: draft.length }] };
  }
}
