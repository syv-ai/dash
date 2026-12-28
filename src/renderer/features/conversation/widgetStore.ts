/**
 * The widgets on screen: how high each page is, which of them main stopped, and
 * which one is open large. What a page says comes through here (`takeSaid`).
 */
import { create } from 'zustand';
import { track } from '@renderer/platform';
import { typeIntoBox } from './typeIntoBox';
import { saidByWidget } from './widgetPage';

/** One place a widget runs in. */
interface Widget {
  taskId: string;
  /** The page as Claude wrote it. */
  html: string;
  /** In the dialog, where its width and so its height are others. */
  isLarge: boolean;
}

/** Its name to main (`editor:servePage`): by its page, so that one drawn anew has its height, and is still stopped if it was. */
export const widgetName = ({ taskId, html, isLarge }: Widget) =>
  `widget:${JSON.stringify([taskId, html, isLarge])}`;

const isWidget = (name: string) => name.startsWith('widget:');
const taskOf = (name: string) => (JSON.parse(name.slice('widget:'.length)) as [string])[0];

interface Widgets {
  heights: ReadonlyMap<string, number>;
  /** Dash didn't answer while they ran (`editor:pagesStopped`); until the person runs them again. */
  stopped: ReadonlySet<string>;
  /** Those folded to their title. */
  folded: ReadonlySet<string>;
  /** The one open in the dialog. */
  large: string | null;
}

const NONE: Widgets = { heights: new Map(), stopped: new Set(), folded: new Set(), large: null };
export const useWidgets = create<Widgets>(() => NONE);

const HEIGHTS_KEPT = 100;

/** Kept here, so that one stays folded as its task is left and come back to. */
export const foldWidget = (name: string, isFolded: boolean) =>
  useWidgets.setState((s) => {
    const others = [...s.folded].filter((folded) => folded !== name);
    return { folded: new Set(isFolded ? [...others, name] : others) };
  });

export const openLarge = (name: string | null) => useWidgets.setState({ large: name });

/** Closes the dialog the large one is in, then runs `then` (`useModalLeave`); null while none is open. */
let leaveLarge: ((then: () => void) => void) | null = null;

/** The large widget is on screen, until the function returned is called. */
export function holdLarge(leave: (then: () => void) => void): () => void {
  leaveLarge = leave;
  return () => {
    leaveLarge = null;
  };
}

export const noteStopped = (names: readonly string[]) =>
  useWidgets.setState((s) => ({
    stopped: new Set([...s.stopped, ...names.filter(isWidget)]),
    large: null,
  }));

export const runAgain = (...names: string[]) =>
  useWidgets.setState((s) => ({
    stopped: new Set([...s.stopped].filter((name) => !names.includes(name))),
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
  if (said?.kind !== 'draft') return;
  // A page can't take the focus by itself, and the box has it after a draft: so each needs the
  // person's own act in the page, and none lands under what they are typing.
  const focused = document.activeElement;
  if (!(focused instanceof HTMLIFrameElement) || focused.src !== address) return;
  track('conversation_widget_drafted');
  const { text } = said;
  const put = () => {
    // The pane a widget is in has the focus as long as the widget has, and so wouldn't be given it.
    if (document.activeElement instanceof HTMLIFrameElement) document.activeElement.blur();
    typeIntoBox(taskOf(name), text);
  };
  if (leaveLarge) leaveLarge(put);
  else put();
}

/** @internal Test seam: the store outlives a test. */
export const forgetWidgets = () => useWidgets.setState(NONE);
