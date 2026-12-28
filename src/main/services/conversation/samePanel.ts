import type { AnswerOutcome } from '@shared/conversation/dock';
import { isKeyed, searchedFor, type Panel } from '@shared/conversation/panel';
import { optionsOf } from '@shared/conversation/panelItems';

/*
 * Whether the panel on screen is still the one from before. These are different
 * questions, not one said several ways: with the wrong one, a key meant for a
 * panel lands on the next.
 */

/** Whether two panels Dash can't read have the same lines, but for the ones their cursors are on. */
const sameLines = (a: Panel, b: Panel): boolean =>
  a.raw.length === b.raw.length &&
  a.raw.every((line, i) => line === b.raw[i] || i === a.cursor || i === b.cursor);

/**
 * What neither the keyboard nor an answer changes in a prompt worked with keys:
 * the forms of one server are titled alike. A field that was filled in may have
 * something said under it.
 */
function fixedIn({ items }: Panel) {
  const field = items.findIndex(({ kind }) => kind === 'field');
  return items.flatMap((item, i): string[] => {
    switch (item.kind) {
      case 'text':
        return field < 0 || i < field ? [item.text] : [];
      case 'quote':
        return [item.text];
      case 'diff':
        return item.lines;
      case 'field':
        return [item.label];
      case 'choice':
        return item.options.map(({ label }) => label);
      default:
        return [];
    }
  });
}

/**
 * Whether `now` is still the panel `panel` was, whatever was typed on it since:
 * a key meant for one prompt must not land on the next, which often has the same
 * title. A command's list changes with each key, so its title names it.
 */
export function isSamePrompt(panel: Panel, now: Panel): boolean {
  if (now.title !== panel.title || now.from !== panel.from) return false;
  // What is said in a chat grows as it is answered.
  if (panel.chat && now.chat) return true;
  if (panel.fidelity === 'plain' || now.fidelity === 'plain') {
    return panel.fidelity === now.fidelity && sameLines(panel, now);
  }
  if (isKeyed(panel)) {
    return !panel.isPrompt || JSON.stringify(fixedIn(now)) === JSON.stringify(fixedIn(panel));
  }
  return !isKeyed(now) && JSON.stringify(now.items) === JSON.stringify(panel.items);
}

/** An option's words without its value: "Theme: dark" is "Theme". */
const nameOf = (label: string) => label.split(': ')[0];

/** Whether `now` is a command's `panel`, left open by what was done in it: the same options, whichever is chosen or set by now. */
function isStillOpen(panel: Panel, now: Panel): boolean {
  if (panel.isPrompt || now.isPrompt || now.title !== panel.title || now.from !== panel.from) {
    return false;
  }
  if (isKeyed(panel) !== isKeyed(now)) return false;
  if (isKeyed(panel) || panel.chat) return isSamePrompt(panel, now);
  const named = (from: Panel) => optionsOf(from).map(({ key, label }) => [key, nameOf(label)]);
  return optionsOf(now).length > 0 && JSON.stringify(named(now)) === JSON.stringify(named(panel));
}

/** Whether `now` is the list `panel` is, whatever each is filtered to. */
export const isSameList = (panel: Panel, now: Panel): boolean =>
  searchedFor(panel) !== null && searchedFor(now) !== null && now.title === panel.title;

/** Whether `now` has the tabs `panel` has, whatever either is titled: an arrow key moves among the same ones. */
export const hasSameTabNames = (panel: Panel, now: Panel): boolean =>
  JSON.stringify(now.tabs.map(({ name }) => name)) ===
  JSON.stringify(panel.tabs.map(({ name }) => name));

/** Whether `now` is `panel` on another of its tabs. */
export const hasSameTabs = (panel: Panel, now: Panel): boolean =>
  !panel.isPrompt &&
  panel.tabs.length > 0 &&
  now.title === panel.title &&
  hasSameTabNames(panel, now);

/**
 * What `now` is to `panel`, the one shown before it. `kept`: the same one, left
 * open, searched or on another tab, so an answer given on it came to something
 * there. `samePrompt`: the same question, whatever was typed on it since.
 * `another`: one to name anew.
 */
export function followsAs(panel: Panel, now: Panel): 'kept' | 'samePrompt' | 'another' {
  if (isStillOpen(panel, now) || isSameList(panel, now) || hasSameTabs(panel, now)) return 'kept';
  return isSamePrompt(panel, now) && isKeyed(panel) === isKeyed(now) ? 'samePrompt' : 'another';
}

/** What picking `keys` on `panel` came to, where `now` is it left open; null when the panel says so itself. */
export function outcomeOf(panel: Panel, keys: readonly string[], now: Panel): AnswerOutcome | null {
  if (panel.chat) return null;
  if (JSON.stringify(optionsOf(now)) !== JSON.stringify(optionsOf(panel))) return 'changed';
  if (JSON.stringify(now.items) !== JSON.stringify(panel.items)) return null;
  const picked = optionsOf(panel).filter(({ key }) => keys.includes(key));
  return picked.length > 0 && picked.every(({ selected }) => selected) ? 'already' : 'nothing';
}
