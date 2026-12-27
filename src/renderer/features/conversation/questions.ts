import type { Panel, PanelItem } from '@shared/conversation/panel';
import { aroundOptions } from './panelBody';

/** One of the questions Claude asks together. */
export interface QuestionStep {
  name: string;
  state: 'answered' | 'now' | 'next';
}

/** The questions Claude asks, at the one on screen. */
export interface Questions {
  steps: QuestionStep[];
  /** The question itself, or whether to send the answers once each has one. */
  question: string;
  /** What else stands over the options: the answers, before they are sent. */
  items: PanelItem[];
}

const HEAD = /^Questions: /;
const ANSWERED = / \(answered\)$/;
/** How the terminal's own field is worked, which Dash's shows by itself. */
const ENTRY_HELP = /^Enter text for option /;

/** A panel of Claude's questions; null for any other. */
export function questionsOf(panel: Panel): Questions | null {
  if (!HEAD.test(panel.title)) return null;
  const names = panel.title.replace(HEAD, '').split(', ');
  const isReview = panel.input.kind === 'confirm';
  const now = isReview ? -1 : names.findIndex((name) => !ANSWERED.test(name));
  const above = panel.input.kind === 'text' ? panel.items : aroundOptions(panel).before;
  const asked = above.flatMap((item) => (item.kind === 'quote' ? [item.text] : []));
  const others = above.filter(
    (item) => item.kind !== 'quote' && !(item.kind === 'text' && ENTRY_HELP.test(item.text)),
  );
  return {
    steps: names.map((name, i) => ({
      name: name.replace(ANSWERED, ''),
      state: ANSWERED.test(name) ? 'answered' : i === now ? 'now' : 'next',
    })),
    question: isReview ? 'Send these answers?' : asked.join('\n') || panel.title,
    items: others,
  };
}
