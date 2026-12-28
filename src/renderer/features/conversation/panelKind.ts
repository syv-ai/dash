import type { LucideIcon } from 'lucide-react';
import type { BackgroundTask } from '@shared/conversation/backgroundTasks';
import {
  isKeyed,
  type AskedLeave,
  type AskedQuestions,
  type Panel,
  type PanelItem,
} from '@shared/conversation/panel';
import { aroundOptions } from '@shared/conversation/panelItems';
import { headOf } from './permission';

/** What stands over a panel. */
interface Head {
  title: string;
  icon?: LucideIcon;
  /** It waits for the person, rather than telling them something. */
  isAsking: boolean;
}

/** What is asked with answers to pick from, by a view that draws its head as part of it. */
type AskedKind =
  | { kind: 'question'; questions: AskedQuestions; title: string }
  | { kind: 'leave'; leave: AskedLeave; isSeveral: boolean };

/** What a panel is, with what the view of it needs. */
export type PanelKind = {
  /** Null where the view draws it itself, or the panel's own lines have to say it. */
  head: Head | null;
  /** An answer shows in the panel itself: only one without effect needs saying. */
  saysItself: boolean;
} & (
  | AskedKind
  | { kind: 'tasks'; tasks: readonly BackgroundTask[] }
  | { kind: 'reading' }
  | { kind: 'keyed' }
  | { kind: 'settings' }
  /** `above` is all a panel says, but for what goes with the options that show. */
  | { kind: 'text'; above: readonly PanelItem[]; initial: string }
  | { kind: 'options'; above: readonly PanelItem[]; isSeveral: boolean }
);

/** Whether there is only something to read, all of it on screen. */
const isReading = ({ fidelity, input, items, hints }: Panel) =>
  fidelity === 'parsed' &&
  input.kind === 'read' &&
  !items.some(({ kind }) => kind === 'more') &&
  !hints.some(({ chord }) => /[↑↓]/.test(chord));

const takesSeveral = ({ input }: Panel) => input.kind === 'number' && input.several;

function askedWithAnswers(panel: Panel): AskedKind | null {
  const { asks, input } = panel;
  if (asks?.kind === 'questions' && input.kind === 'number') {
    return { kind: 'question', questions: asks, title: namedOn(panel).title };
  }
  if (asks?.kind === 'leave' && input.kind !== 'text') {
    return { kind: 'leave', leave: asks, isSeveral: takesSeveral(panel) };
  }
  return null;
}

/** What is asked, or else what the panel is called. */
function namedOn({ asks, settings, title }: Panel): Omit<Head, 'isAsking'> {
  if (asks?.kind === 'leave') {
    const { icon, question } = headOf(asks);
    return { icon, title: question };
  }
  const question = asks?.isReview ? 'Send these answers?' : asks?.question;
  return { title: question ?? settings?.part ?? title };
}

/** The one decision on how a panel is drawn: the first kind that fits, as one may look like several. */
export function panelKind(panel: Panel): PanelKind {
  const { asks, input, settings, tasks } = panel;
  const asked = askedWithAnswers(panel);
  const headed = (isAsking: boolean) => (asked ? null : { ...namedOn(panel), isAsking });
  // In a list any key may change a row, and a setting its value.
  const saysItself = isKeyed(panel) || settings !== undefined;

  if (tasks) {
    const head = { title: 'Background tasks', isAsking: false };
    return { kind: 'tasks', tasks, head, saysItself };
  }
  if (isReading(panel)) return { kind: 'reading', head: headed(false), saysItself };
  const head = headed(true);
  if (isKeyed(panel)) return { kind: 'keyed', head, saysItself };
  if (settings?.hasSwitches) return { kind: 'settings', head, saysItself };
  if (asked) return { ...asked, head, saysItself };
  const said = asks?.kind === 'questions' ? asks.items : null;
  if (input.kind === 'text') {
    const above = said ?? panel.items;
    return { kind: 'text', above, initial: input.value, head, saysItself };
  }
  const above = said ?? aroundOptions(panel).before;
  return { kind: 'options', above, isSeveral: takesSeveral(panel), head, saysItself };
}
