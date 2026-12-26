import { editorOpener, monaco } from '@renderer/features/editor/browser';
import { useEditors, useEditorTabs, useListFold } from '@renderer/features/editor';
import { commitGraph, useGit } from '@renderer/features/git';
import { openLink as linksHandler } from '@renderer/features/links';
import {
  bundledNotes,
  closeWhatsNew,
  openWhatsNew,
  useWhatsNew,
} from '@renderer/features/notifications';
import { useSystemHealthStore } from '@renderer/features/systemHealth';
import { moveConversation, openNewTask, openTaskSettings } from '@renderer/features/tasks';
import { useCommentsStore } from '@renderer/features/comments';
import { commandRows } from '@renderer/features/palette';
import { commands, focus } from '@renderer/state/keyboard';
import { sessionRegistry } from '@renderer/features/terminal/browser';
import { confirm, ipc, openLink, setLinkHandler, toast, unwrap } from '@renderer/platform';
import { selectActiveTask, useProjects } from '@renderer/state/projects';
import { useRuntime } from '@renderer/state/runtime';
import { useSettings } from '@renderer/state/settings';
import { useUi } from '@renderer/state/ui';
import { RAIL_PX } from '@renderer/ui/components';
import { layout, useLayout } from './layout/layoutStore';
import { SHELL_MIN_PX } from '@shared/shellWidth';
import { compareVersions } from '@shared/versions';

/**
 * What the CDP smoke run (scripts/smoke) reaches in the page, read
 * synchronously as `window.__dashSmoke`: a dynamic `import()` evaluated over
 * CDP can leave a promise V8 collects, which fails the evaluate.
 */
export const dashSmoke = {
  bundledNotes,
  closeWhatsNew,
  commitGraph,
  compareVersions,
  confirm,
  editorOpener,
  ipc,
  layout,
  linksHandler,
  monaco,
  moveConversation,
  openLink,
  openNewTask,
  openTaskSettings,
  openWhatsNew,
  /** What `>` lists, opened from the pane focused now. */
  paletteRows: () => commandRows(commands.all(), focus.pane()?.id ?? null),
  RAIL_PX,
  /** A command run where focus is, as its chord or the palette would: for those with no default chord. */
  runCommand: (id: string) => commands.run(id),
  selectActiveTask,
  SHELL_MIN_PX,
  sessionRegistry,
  setLinkHandler,
  toast,
  unwrap,
  useCommentsStore,
  useEditors,
  useEditorTabs,
  useGit,
  useLayout,
  useListFold,
  useProjects,
  useRuntime,
  useSettings,
  useSystemHealthStore,
  useUi,
  useWhatsNew,
};

export type DashSmoke = typeof dashSmoke;
