import { withoutControlChars } from '@shared/controlText';
import type { PanelAction } from '@shared/conversation/dock';
import { chordBytes, isKeyed, takesChord, type Panel } from '@shared/conversation/panel';
import { ESCAPE, viewIn } from '@main/claudeContract/screenReader';
import {
  answerPrompt,
  cancelPanel,
  enterText,
  InputRefused,
  pressKeys,
  pressOnOption,
  searchList,
  showTab,
  slideTo,
  pressOnItem,
  type SessionTerminal,
} from './sessionInput';

/** Enter as a hint names it, not its bytes. */
const ENTER_CHORD = 'enter';

/** Whether an action is meant to settle the panel, not to move about in it. */
export const isAnswer = (action: PanelAction): boolean =>
  action.do === 'pick' ||
  action.do === 'open' ||
  action.do === 'enter' ||
  // As its last key: what comes before may only be the way there.
  ((action.do === 'press' || action.do === 'use') &&
    action.chord.split(' ').at(-1) === ENTER_CHORD);

/** Text for a panel's own line, which takes no line break. */
const onOneLine = (text: string) =>
  withoutControlChars(text)
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join(' ');

/** Picks a task in the list of them, and to look at it in the menu that comes of that. */
async function openTask(
  terminal: SessionTerminal,
  panel: Panel,
  { key, label }: { key: string; label: string },
): Promise<void> {
  if (!panel.tasks?.some((task) => task.key === key && task.label === label)) {
    throw new InputRefused('STALE');
  }
  await answerPrompt(terminal, panel, { keys: [key] });
  const now = await terminal.read();
  const view = now.kind === 'panel' && viewIn(now.panel);
  if (view) await answerPrompt(terminal, now.panel, { keys: [view.key] });
}

/** Does on the terminal what the person did on `panel`. */
export function perform(
  terminal: SessionTerminal,
  panel: Panel,
  action: PanelAction,
): Promise<void> {
  switch (action.do) {
    case 'pick': {
      const { keys, note, label, own } = action;
      const offered = panel.items.flatMap((item) =>
        item.kind === 'option' && (label === undefined || item.label === label) ? [item.key] : [],
      );
      if (!keys.every((key) => offered.includes(key))) throw new InputRefused('STALE');
      return answerPrompt(terminal, panel, {
        keys,
        note: note && onOneLine(note),
        own: own && onOneLine(own),
      });
    }
    case 'open':
      return openTask(terminal, panel, action);
    case 'enter':
      return enterText(terminal, panel, onOneLine(action.text));
    case 'tab':
      return showTab(terminal, panel, action.name);
    case 'search':
      return searchList(terminal, panel, onOneLine(action.text));
    case 'cancel':
      return isKeyed(panel)
        ? pressKeys(terminal, panel, [ESCAPE], () => true)
        : cancelPanel(terminal, panel);
    case 'press': {
      const keys = chordBytes(action.chord);
      if (!keys) throw new InputRefused('NOT_TAKEN');
      if (action.option === undefined || isKeyed(panel)) {
        return pressKeys(terminal, panel, keys, (now) => takesChord(now, action.chord));
      }
      if (!takesChord(panel, action.chord)) throw new InputRefused('STALE');
      return pressOnOption(terminal, panel, action.option, keys);
    }
    case 'use': {
      const keys = chordBytes(action.chord);
      if (!keys) throw new InputRefused('NOT_TAKEN');
      return pressOnItem(terminal, panel, action.item, keys);
    }
    case 'slide':
      return slideTo(terminal, panel, action.to);
    case 'type':
      return pressKeys(terminal, panel, [onOneLine(action.text)]);
  }
}
