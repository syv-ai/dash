import { useCallback, useInsertionEffect, useRef } from 'react';
import { isFileComment, type DiffComment } from '@shared/diffComments';
import { basename } from '@shared/paths';
import { placeOrder, type NavStop } from '@renderer/features/files';
import type { Teardown } from '@renderer/platform';
import { useCommentsStore } from './commentsStore';

/** A note or comment at its place in the files. */
export interface NoteStop extends NavStop {
  note: DiffComment;
}

/** Where a note stops: its first line, or line 0 (ahead of its file's
 *  lines) for one on the whole file. */
export const stopLine = (c: DiffComment): number => c.startLine ?? 0;

/**
 * The view's notes and comments (`scope`), replies left to their threads, in
 * the files' order at `lineOf` (as stored by default): what ⌥F9 steps through
 * and Go to… lists.
 */
export function scopeNotes(
  byFile: Readonly<Record<string, readonly DiffComment[]>>,
  scope: string,
  lineOf: (c: DiffComment) => number = stopLine,
): NoteStop[] {
  return Object.values(byFile)
    .flat()
    .filter((c) => c.viewScope === scope && c.replyTo == null)
    .map((c) => ({ path: c.filePath, line: lineOf(c), id: c.id, note: c }))
    .sort(placeOrder);
}

/** A note's row: its file's name and line (`app.ts:12`; `app.ts` for one on
 *  the whole file), and its text's first line. */
export function noteListing(stop: NoteStop): { place: string; text: string } {
  const name = basename(stop.path);
  return {
    place: isFileComment(stop.note) ? name : `${name}:${stop.line}`,
    text: stop.note.text.split('\n', 1)[0]!,
  };
}

/** The task view on screen: its task, the scope its editor shows, and how to show a note there. */
export interface NotesView {
  taskId: string;
  scope: string;
  show(scope: string, path: string, commentId: string): void;
}

const views: Array<() => NotesView> = [];
/** The note whose menu opens once its pane reveals it. */
let menuAsk: string | null = null;

/** The notes of the task view on screen (the latest offered), and showing one there. */
export const notesOnScreen = {
  offer(view: () => NotesView): Teardown {
    views.push(view);
    return () => {
      const at = views.indexOf(view);
      if (at >= 0) views.splice(at, 1);
    };
  },

  /** Its view's notes, in ⌥F9's order; none with no view, or while comments are off. */
  list(): NoteStop[] {
    const view = views.at(-1)?.();
    const { taskId, disabled, byFile } = useCommentsStore.getState();
    if (!view || disabled || taskId !== view.taskId) return [];
    return scopeNotes(byFile, view.scope);
  },

  /** Show `note` where it was written, its lines selected, its menu (⌘.'s) open. */
  open(note: DiffComment): void {
    const view = views.at(-1)?.();
    if (!view) return;
    menuAsk = note.id;
    view.show(note.viewScope, note.filePath, note.id);
  },
};

/** Whether the comment `id` a pane just revealed has its menu asked for; any reveal ends the ask. */
export function takeMenuAsk(id: string): boolean {
  const asked = menuAsk === id;
  menuAsk = null;
  return asked;
}

/** Offers the task view's notes while the element the returned ref is set on is mounted. */
export function useNotesOnScreen(
  view: NotesView,
): (el: HTMLElement | null) => Teardown | undefined {
  // The view changes every render; the offer reads the latest through this ref.
  const latest = useRef(view);
  useInsertionEffect(() => {
    latest.current = view;
  });
  return useCallback(
    (el: HTMLElement | null) => (el ? notesOnScreen.offer(() => latest.current) : undefined),
    [],
  );
}
