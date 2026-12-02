// The app's project list and its task rows, as the run and the screenshot
// walk reach them. Each takes the run's context (cdp.mjs).

/** The project list, brought out of its rail if an open editor folded the sidebar. */
export const appShown = ({ until }) =>
  until(() => {
    document.querySelector('[aria-label="Show sidebar"]')?.click();
    return document.querySelectorAll('[role=tree][aria-label=Projects] [role=treeitem]').length;
  });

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
