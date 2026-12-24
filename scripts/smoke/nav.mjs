// The app's project list, its task rows and the task's editor, as the run and
// the screenshot walk reach them. Each takes the run's context (cdp.mjs).

/** The project list, once it shows. Only waits: a group that left the app
 *  sidebar on its rail is the layout guard's to report. */
export const appShown = ({ until }) =>
  until(() => document.querySelectorAll('[role=tree][aria-label=Projects] [role=treeitem]').length);

/** The project list, the app sidebar brought out of its rail for it: where a
 *  walk starts, on whatever layout the app was left in. */
export const showProjects = ({ until }) =>
  until(() => {
    document.querySelector('[aria-label="Show sidebar"]')?.click();
    return document.querySelectorAll('[role=tree][aria-label=Projects] [role=treeitem]').length;
  });

/** How long the task sidebar may take to end a motion or close its editor. */
const CLOSE_MS = 15_000;

/**
 * Close the active task's editor, as Esc closes it, and wait for the task
 * sidebar to settle narrow; whether it did, each wait that ran out a failed
 * check. The close waits for a motion under way, so smoke never closes an
 * editor that is still easing open: the app then keeps a fold of the list
 * column that nobody made, a defect these checks do not cover.
 */
export async function closeEditor({ inPage, within, check }) {
  const timedOut = (what) => check(false, `${what} within ${CLOSE_MS / 1000} s`);
  const still = () => window.__dashSmoke.useLayout.getState().motionPhase === null;
  if (!(await within(CLOSE_MS, still)))
    return timedOut("the task sidebar's motion before the editor's close did not end");
  await inPage(() => {
    const { layout, selectActiveTask, useProjects } = window.__dashSmoke;
    const cwd = selectActiveTask(useProjects.getState())?.path;
    if (cwd) layout.actions.closeEditor(cwd);
  });
  const closed = await within(CLOSE_MS, () => {
    const { selectActiveTask, useEditors, useProjects } = window.__dashSmoke;
    const task = selectActiveTask(useProjects.getState());
    return !(task && useEditors.getState().byCwd[task.path]);
  });
  if (!closed) return timedOut("the task's editor did not close");
  if (!(await within(CLOSE_MS, still)))
    return timedOut("the task sidebar's motion after the editor's close did not end");
  return true;
}

/**
 * Where a person's focus in an editor is: the element Monaco takes keys on.
 * Not its `textarea`, a stand-in Monaco itself does not count as focus: with
 * focus there, a file swapped in under it (a tab step) leaves focus on <body>
 * till Dash heals it, and a key sent in between is lost. The modified side's,
 * since a diff's hidden original has one too.
 */
export const EDITOR_INPUT =
  '.monaco-editor:not(.original-in-monaco-diff-editor) .native-edit-context';

/** Click the tree row keyed `key`. */
export const select = ({ inPage }, key) =>
  inPage((k) => document.querySelector(`[role=treeitem][data-key="${k}"]`)?.click(), key);

/** The first `count` task rows' keys, unfolding projects until that many show. */
export const listedTasks = ({ until }, count) =>
  until(async (n) => {
    const taskKeys = () =>
      [...document.querySelectorAll('[role=treeitem][data-key^="t:"]')].map(
        (row) => row.dataset.key,
      );
    for (const fold of document.querySelectorAll(
      '[role=treeitem][data-key^="p:"] [aria-label=Expand]',
    )) {
      if (taskKeys().length >= n) break;
      fold.click();
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    return taskKeys().length >= n ? taskKeys().slice(0, n) : null;
  }, count);
