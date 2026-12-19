import type { ReactNode } from 'react';
import type { DiffCommentKind } from '@shared/diffComments';
import type { TextRange } from '@renderer/lib';
import type { BoundEditor, EditorExtension } from './binding/EditorController';
import type { RailMarkSource } from './editor/railMarks';
import type { EditorLayout, GroupIndex } from './tabs/editorLayout';
import type { EditorView } from './types';
import type { LineRange } from '@shared/lineRange';

/*
 * The editor's layers port. What is drawn on a file besides its code (notes
 * and comments, a PR's review threads, the steps between them) belongs to
 * features above the editor. The editor does not import them: its host hands
 * it `EditorLayers`: two hooks the editor calls with what it lends (a
 * surface), and which answer with what to draw in the slots the editor keeps
 * (`PaneLayers`); and, per pane, what the layers do on its Monaco widget
 * outside React (`PaneBound`: extensions the pane's controller binds).
 */

/** What the editor's groups lend their layers: the workspace's view and tabs. */
export interface GroupSurface {
  /** The workspace's view (a pane may show another: a file outside the worktree). */
  view: EditorView;
  /** The task whose comments show here, or null. */
  activeTaskId: string | null;
  projectId: string | null;
  cwd: string;
  layout: EditorLayout;
  /** Open a file and reveal `range` once it shows. */
  openAt(path: string, range: TextRange): void;
  openPreview(path: string): void;
}

/** What a pane lends its layers: the file it shows. What they do on its
 *  Monaco widget is their extensions' (`bindPane`); a hook only reads the
 *  widget's geometry (`editor`), for what it draws over the code. */
export interface PaneSurface {
  group: GroupIndex;
  cwd: string;
  filePath: string;
  view: EditorView;
  /** The task whose comments show here, or null. */
  activeTaskId: string | null;
  projectId: string | null;
  /** The file is in the workspace's folder; one outside it opens plain. */
  inWorktree: boolean;
  /** The file's load is on screen: decorations go on the models now shown. */
  isFileLoaded: boolean;
  /** The rendered preview covers the code: nothing can be written on it. */
  previewing: boolean;
  /** The load on screen; a new number with each fresh one (0 before the first). */
  loadId: number;
  /** '' until it loads. */
  language: string;
  /** The pane's widget, bound by its controller; null while none is. */
  editor: BoundEditor | null;
  /** The editor area: overlays are positioned in it. */
  area: HTMLDivElement | null;
  /** A comment to reveal once it lives on this file, then `onClearReveal`. */
  revealCommentId: string | null;
  onClearReveal(): void;
  onNavigateToComment(scope: string, filePath: string, commentId: string): void;
}

/** What a pane's render tells its layers' extensions: what its hooks are told. */
export interface LayerContext<Groups = unknown> {
  pane: PaneSurface;
  groups: Groups;
}

/** What a layer does on a pane's Monaco widget, outside React: bound by the
 *  pane's controller, and told the pane's context after each render, once
 *  what that render drew is in the page. */
export type LayerExtension<Groups = unknown> = EditorExtension<LayerContext<Groups>>;

/** What the layers hold on one pane, for the pane's life. */
export interface PaneBound<Groups = unknown> {
  /** Bound to the pane's widget after the editor's own, let go before them.
   *  What one finds out it publishes itself (a signal `usePane` reads). */
  extensions: readonly LayerExtension<Groups>[];
}

/** What a note or comment is written on: lines of the file, or the file as a whole. */
export type ComposeTarget = LineRange | 'file';

/** Why no comment can be written on a file: outside a PR view, or on a file
 *  the PR doesn't change. */
export type NoComment = 'no-pr' | 'not-in-pr';

/** The context menu's Add comment / Add note, here and on the file. */
export interface Compose {
  /** Why a comment can't be written here (its items show disabled with it); null where one can. */
  noComment: NoComment | null;
  onCompose: (target: ComposeTarget, kind: DiffCommentKind) => void;
}

/** What the layers draw on a pane, slot by slot. */
export interface PaneLayers {
  /** Comments in the open view: shown after a commit view's "Showing …" label. */
  commentCount: number;
  /** Reading controls in the file's toolbar, ahead of its toggles. */
  headerActions: ReactNode;
  /** Writing on the lines a right-click names; absent where comments are off. */
  compose: Compose | undefined;
  /** Something sits in the gutter beside the line numbers: keep room for it. */
  gutter: boolean;
  /** The review rail's marks, in the order they paint within a kind. */
  marks: readonly RailMarkSource[];
  /** Drawn over the code, inside the editor area. */
  overlays: ReactNode;
  /** Below the code, not over it. */
  footer: ReactNode;
}

/**
 * The layers a host hands the editor. The two hooks are called on every
 * render of the groups and of each pane: pass the same object for the
 * editor's life.
 */
export interface EditorLayers<
  Groups = unknown,
  Bound extends PaneBound<Groups> = PaneBound<Groups>,
> {
  /** Once for the editor's groups: what its panes share. */
  useGroups(surface: GroupSurface): Groups;
  /** Once per pane, as it mounts: what the layers hold on it. */
  bindPane(): Bound;
  /** Once per pane, with what `useGroups` and its `bindPane` answered. */
  usePane(pane: PaneSurface, groups: Groups, bound: Bound): PaneLayers;
}

const NOTHING: PaneLayers = {
  commentCount: 0,
  headerActions: null,
  compose: undefined,
  gutter: false,
  marks: [],
  overlays: null,
  footer: null,
};

/** An editor with code alone. */
export const NO_LAYERS: EditorLayers = {
  useGroups: () => null,
  bindPane: () => ({ extensions: [] }),
  usePane: () => NOTHING,
};
