/**
 * The pages of the widgets that run, each in a box of its own that outlives the
 * place it is shown in: a page keeps what was done in it when its task is left,
 * and as it is opened large. An iframe starts afresh wherever it is put in, but
 * for `moveBefore`, which moves it as it runs. So the boxes are moved by hand,
 * between a widget's place and one out of sight, and `LivePagesHost` draws into them.
 */
import { create } from 'zustand';
import { clock, type Teardown } from '@renderer/platform';
import { focus } from '@renderer/state/keyboard';
import { foldWidget, forgetFields, isFoldedAway, noteAfresh, taskOf } from './widgetStore';

export interface LivePage {
  key: number;
  /** Its `widgetName`. */
  name: string;
  html: string;
  box: HTMLElement;
}

export const useLivePages = create<{ pages: readonly LivePage[] }>(() => ({ pages: [] }));

/** How many run out of sight: each is a process. One past that is ended, its fields kept. */
const PARKED_MOST = 8;

/** Those out of sight, the longest there first. */
const parked = new Set<LivePage>();
let nextKey = 0;

/** Where a page runs out of sight: rendered, as a frame without a box loses where it was scrolled to. */
let lot: HTMLElement | null = null;
function lotOf(): HTMLElement {
  if (lot?.isConnected) return lot;
  lot = document.createElement('div');
  lot.className = 'pointer-events-none invisible fixed top-0 left-0 size-0 overflow-hidden';
  lot.setAttribute('aria-hidden', 'true');
  document.body.append(lot);
  return lot;
}

function end(ended: readonly LivePage[]): void {
  if (ended.length === 0) return;
  for (const page of ended) {
    parked.delete(page);
    page.box.remove();
  }
  useLivePages.setState((s) => ({ pages: s.pages.filter((page) => !ended.includes(page)) }));
}

const pagesWhere = (matches: (name: string) => boolean) =>
  useLivePages.getState().pages.filter(({ name }) => matches(name));

/** Whether a page of the widget runs out of sight, to be shown at once. */
export const isParked = (name: string) => [...parked].some((page) => page.name === name);

/** Shows the widget's page in `place`, the one it had if that still runs; the teardown puts it out of sight. */
export function showPage(name: string, html: string, place: HTMLElement): () => void {
  let page = [...parked].find((kept) => kept.name === name);
  if (page) {
    parked.delete(page);
    page.box.style.width = '';
    place.moveBefore(page.box, null);
  } else {
    page = { key: nextKey++, name, html, box: document.createElement('div') };
    place.append(page.box);
    const started = page;
    useLivePages.setState((s) => ({ pages: [...s.pages, started] }));
  }
  const shown = page;
  return () => park(shown);
}

const isOutOfSight = (page: LivePage) => parked.has(page) || isFoldedAway(page.name);

/**
 * What is typed next is not for a page nobody sees. For some seconds after a click in it
 * a page may take the focus back (`window.ts` holds it off only without one), so its click is
 * used up first: `window.open` does that for every frame, and main opens nothing for it.
 */
function takeKeyboardFrom({ box }: LivePage): void {
  // eslint-disable-next-line links/window-open -- no link: no window comes of it
  window.open('about:blank');
  const focused = document.activeElement;
  if (focused instanceof HTMLElement && box.contains(focused)) focused.blur();
}

/** Folds the widget to its title, or opens it: folded, its page runs on, out of sight. */
export function foldPage(name: string, isFolded: boolean): void {
  foldWidget(name, isFolded);
  if (isFolded) pagesWhere((other) => other === name).forEach(takeKeyboardFrom);
}

/**
 * Takes the keyboard back from a page out of sight. One that asked for it just before its click
 * was used up gets it after, which only the window's blur tells.
 */
export function watchKeyboard(): Teardown {
  const onBlur = () =>
    // Later: what has the focus is not set yet.
    clock.after(0, () => {
      const page = useLivePages
        .getState()
        .pages.find(({ box }) => box.contains(document.activeElement));
      if (!page || !isOutOfSight(page)) return;
      takeKeyboardFrom(page);
      focus.heal();
    });
  window.addEventListener('blur', onBlur);
  return () => window.removeEventListener('blur', onBlur);
}

function park(page: LivePage): void {
  if (!useLivePages.getState().pages.includes(page)) return;
  // As wide as it was, or it would lay itself out anew, and have another height as it comes back.
  const width = page.box.clientWidth;
  if (width > 0) page.box.style.width = `${width}px`;
  lotOf().moveBefore(page.box, null);
  parked.add(page);
  // Later, as React gives the focus back to what had it at the end of the commit this runs in.
  queueMicrotask(() => {
    if (isOutOfSight(page)) takeKeyboardFrom(page);
  });
  end([...parked].slice(0, -PARKED_MOST));
}

/** Ends the widget's pages, to be started from their beginning wherever they show. */
export function startAfresh(name: string): void {
  const isIt = (other: string) => other === name;
  forgetFields(isIt);
  end(pagesWhere(isIt));
  noteAfresh(name);
}

/** Ends the pages main stopped, whose processes are gone. */
export const endStopped = (names: readonly string[]) =>
  end(pagesWhere((name) => names.includes(name)));

/** Ends the pages of the tasks that are gone, or no longer show as a conversation, and forgets their fields. */
export function letGoOf(isGone: (taskId: string) => boolean): void {
  const matches = (name: string) => isGone(taskOf(name));
  forgetFields(matches);
  end(pagesWhere(matches));
}

/** @internal Test seam: the pages outlive a test. */
export const endAll = () => end(useLivePages.getState().pages);
