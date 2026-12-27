import type { AskedQuestions, Panel } from '@shared/conversation/panel';
import { aroundOptions } from '@shared/conversation/panelItems';

const HEAD = /^Questions: /;
const ANSWERED = / \(answered\)$/;
/** How the terminal's own field is worked, which Dash's shows by itself. */
const ENTRY_HELP = /^Enter text for option /;

/** The questions a panel asks; null for any other. */
export function questionsIn(
  panel: Pick<Panel, 'title' | 'input' | 'items'>,
): AskedQuestions | null {
  if (!HEAD.test(panel.title)) return null;
  const names = panel.title.replace(HEAD, '').split(', ');
  const isReview = panel.input.kind === 'confirm';
  const now = isReview ? -1 : names.findIndex((name) => !ANSWERED.test(name));
  const above = panel.input.kind === 'text' ? panel.items : aroundOptions(panel).before;
  const asked = above.flatMap((item) => (item.kind === 'quote' ? [item.text] : []));
  return {
    kind: 'questions',
    steps: names.map((name, i) => ({
      name: name.replace(ANSWERED, ''),
      state: ANSWERED.test(name) ? 'answered' : i === now ? 'now' : 'next',
    })),
    isReview,
    question: asked.join('\n') || null,
    items: above.filter(
      (item) => item.kind !== 'quote' && !(item.kind === 'text' && ENTRY_HELP.test(item.text)),
    ),
  };
}
