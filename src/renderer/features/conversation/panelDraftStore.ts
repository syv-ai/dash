/**
 * What the person has written, and ticked, on the panel each task's session has
 * open and has not answered with yet: the panel's view goes with each switch to
 * another task. It goes when the panel does.
 */
import { useCallback, useState } from 'react';
import { create } from 'zustand';
import type { Dock } from '@shared/conversation/dock';
import type { Panel } from '@shared/conversation/panel';

interface PanelDraft {
  rev: number;
  /** What the panel asks, by which it is known again after its dock was away. */
  asked: string | null;
  /** Its dock went away. The next counts its panels from the start again, so `rev` may be another's. */
  isAway: boolean;
  written: Readonly<Record<string, unknown>>;
}

type PanelDrafts = Readonly<Record<string, PanelDraft | undefined>>;

const usePanelDrafts = create<PanelDrafts>(() => ({}));

const NOTHING: PanelDraft['written'] = Object.freeze({});

/** A chat grows as it is answered, so its title names it; an option may be chosen by now. */
const askedBy = ({ title, from, chat, asks, items }: Panel): string =>
  JSON.stringify([
    title,
    from,
    !chat && [asks, items.map((item) => (item.kind === 'option' ? [item.key, item.label] : item))],
  ]);

/** Main's word on a dock: what was written stays for as long as the panel it is for does. */
export function followPanel(taskId: string, dock: Dock): void {
  const held = usePanelDrafts.getState()[taskId];
  const set = (to: PanelDraft | undefined) => usePanelDrafts.setState({ [taskId]: to });
  if (dock.kind === 'compose') {
    if (held) set(undefined);
  } else if (dock.kind !== 'panel') {
    if (held && !held.isAway) set({ ...held, isAway: true });
  } else {
    const { rev } = dock;
    const asked = askedBy(dock.panel);
    const isSame = held && (held.isAway ? held.asked === asked : held.rev === rev);
    set({ rev, asked, isAway: false, written: isSame ? held.written : NOTHING });
  }
}

/** Writes `field` of the panel `rev`, unless that has given way to another. */
function write(taskId: string, rev: number, field: string, to: (was: unknown) => unknown): void {
  const held = usePanelDrafts.getState()[taskId] ?? {
    ...{ rev, asked: null, isAway: false, written: NOTHING },
  };
  if (held.rev !== rev) return;
  const written = { ...held.written, [field]: to(held.written[field]) };
  usePanelDrafts.setState({ [taskId]: { ...held, written } });
}

/** `useState` for a `field` of a panel, kept while the panel is open though its view isn't. */
export function usePanelDraft<T>(
  { taskId, rev }: { taskId: string; rev: number },
  field: string,
  initial: () => T,
): [T, (to: T | ((was: T) => T)) => void] {
  const [first] = useState(initial);
  const kept = usePanelDrafts((s) => {
    const held = s[taskId];
    return held?.rev === rev ? held.written[field] : undefined;
  }) as T | undefined;
  const set = useCallback(
    (to: T | ((was: T) => T)) =>
      write(taskId, rev, field, (was) =>
        to instanceof Function ? to((was as T | undefined) ?? first) : to,
      ),
    [taskId, rev, field, first],
  );
  return [kept ?? first, set];
}
