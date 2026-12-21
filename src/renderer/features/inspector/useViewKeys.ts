import { useChordKeysOf } from '@renderer/state/keyboard';
import { DETAILS_PLACE } from './commands';
import { SIDEBAR_VIEWS, type SidebarView } from './sidebarViews';

const KEYED = [
  ...SIDEBAR_VIEWS.flatMap(({ id, place }) =>
    place ? [{ view: id, command: place.command }] : [],
  ),
  { view: 'details' as const, command: DETAILS_PLACE.command },
];
const COMMANDS = KEYED.map((k) => k.command);

/** Each view's chord as keycaps, for the tabs, Details and the rail that show it. */
export function useViewKeys(): Partial<Record<SidebarView, readonly string[]>> {
  const keys = useChordKeysOf(COMMANDS);
  return Object.fromEntries(KEYED.map(({ view }, i) => [view, keys[i]]));
}
