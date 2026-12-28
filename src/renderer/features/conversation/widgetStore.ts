/**
 * The widgets on screen: how high each page is, which of them main stopped, and
 * which one is open large. What a page says comes through here (`takeSaid`).
 */
import { create } from 'zustand';
import { toast, track } from '@renderer/platform';
import { draftFromPage } from './draftStore';
import { saidByWidget, type Fields } from './widgetPage';

/** Its name to main (`editor:servePage`): by its page, so that one drawn anew has its height, and is still stopped if it was. */
export const widgetName = (taskId: string, html: string) =>
  `widget:${JSON.stringify([taskId, html])}`;

const isWidget = (name: string) => name.startsWith('widget:');
export const taskOf = (name: string) => (JSON.parse(name.slice('widget:'.length)) as [string])[0];

interface Widgets {
  heights: ReadonlyMap<string, number>;
  /** Dash didn't answer while they ran (`editor:pagesStopped`); until the person runs them again. */
  stopped: ReadonlySet<string>;
  /** Those folded to their title. */
  folded: ReadonlySet<string>;
  /** How often each was started afresh: every place it shows in then asks for a new page. */
  runs: ReadonlyMap<string, number>;
  /** The one open in the dialog. */
  large: string | null;
}

const NONE: Widgets = {
  heights: new Map(),
  stopped: new Set(),
  folded: new Set(),
  runs: new Map(),
  large: null,
};
export const useWidgets = create<Widgets>(() => NONE);

const HEIGHTS_KEPT = 100;
/** Until the page says how high it is. */
const FIRST_HEIGHT = 160;
/** Past it the page scrolls in its frame, but in the dialog, which scrolls for it. */
const MOST_HEIGHT = 960;

/** How high the page shows in its reply; `isLarge` in the dialog. */
export const usePageHeight = (name: string, isLarge: boolean): number =>
  useWidgets((s) => {
    const height = s.heights.get(name) ?? FIRST_HEIGHT;
    return isLarge ? height : Math.min(height, MOST_HEIGHT);
  });

/** What was filled in in each page, for one that has to start anew (`livePages`). In memory alone. */
const fields = new Map<string, Fields>();
const FIELDS_KEPT = 100;

export const fieldsOf = (name: string): Fields => fields.get(name) ?? [];

export function forgetFields(matches: (name: string) => boolean): void {
  for (const name of [...fields.keys()].filter(matches)) fields.delete(name);
}

/** Kept here, so that one stays folded as its task is left and come back to. */
export const foldWidget = (name: string, isFolded: boolean) =>
  useWidgets.setState((s) => {
    const others = [...s.folded].filter((folded) => folded !== name);
    return { folded: new Set(isFolded ? [...others, name] : others) };
  });

export const noteAfresh = (name: string) =>
  useWidgets.setState((s) => ({ runs: new Map(s.runs).set(name, (s.runs.get(name) ?? 0) + 1) }));

/** Folded, and not open large: its page can't be seen. */
export const isFoldedAway = (name: string) => {
  const { folded, large } = useWidgets.getState();
  return folded.has(name) && large !== name;
};

export const openLarge = (name: string | null) => useWidgets.setState({ large: name });

export const noteStopped = (names: readonly string[]) =>
  useWidgets.setState((s) => ({
    stopped: new Set([...s.stopped, ...names.filter(isWidget)]),
    large: null,
  }));

export const runAgain = (name: string) =>
  useWidgets.setState((s) => ({
    stopped: new Set([...s.stopped].filter((stopped) => stopped !== name)),
  }));

/** What the page at `address` said, which may be anything. */
export function takeSaid(name: string, address: string, words: string): void {
  if (!isWidget(name)) return;
  const said = saidByWidget(words);
  if (said?.kind === 'height') {
    useWidgets.setState((s) => {
      if (s.heights.get(name) === said.height) return s;
      const others = [...s.heights].filter(([key]) => key !== name).slice(1 - HEIGHTS_KEPT);
      return { heights: new Map([...others, [name, said.height]]) };
    });
  }
  if (said?.kind === 'fields') {
    fields.delete(name);
    fields.set(name, said.fields);
    for (const oldest of [...fields.keys()].slice(0, -FIELDS_KEPT)) fields.delete(oldest);
  }
  if (said?.kind !== 'draft') return;
  // Only the page the person is in may write, and not while they write in the box, nor from out of
  // sight. (A page can take the focus by itself for some seconds after a click in it alone.) The page keeps the focus: with it in the box, the Enter they
  // meant for the page would send what the page wrote.
  const focused = document.activeElement;
  if (!(focused instanceof HTMLIFrameElement) || focused.src !== address) return;
  if (focused.closest('[aria-hidden=true]') || isFoldedAway(name)) return;
  if (!draftFromPage(taskOf(name), name, said.text)) return;
  track('conversation_widget_drafted');
  // The large one covers the box.
  if (useWidgets.getState().large === name) toast.info('The text is in the message box');
}

/** @internal Test seam: the store outlives a test. */
export function forgetWidgets(): void {
  useWidgets.setState(NONE);
  fields.clear();
}
