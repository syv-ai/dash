// The shell's layout around each check group of the walk: a group that leaves
// a sidebar narrower, another task active or an editor open fails under its
// own name, rather than a later group failing far from the cause. A group
// that changes the layout by design names what it changes (`leaves`).

const SETTLE_MS = 300;
const SETTLE_TRIES = 20;
/** Two widths this close are the same; a panel's sub-pixel rounding moves. */
const SLACK_PX = 2;

/**
 * In the page: what the shell shows. Widths in CSS px; `editor` is the active
 * task's, `none`, `hidden` (folded) or `shown`.
 */
const shellLayout = () => {
  const width = (id) =>
    Math.round(document.getElementById(id)?.getBoundingClientRect().width ?? -1);
  const { selectActiveTask, useEditors, useProjects } = window.__dashSmoke;
  const task = selectActiveTask(useProjects.getState());
  const editor = task ? useEditors.getState().byCwd[task.path] : undefined;
  return {
    sidebar: width('sidebar'),
    changes: width('changes'),
    task: task?.id ?? null,
    editor: !editor ? 'none' : editor.hidden ? 'hidden' : 'shown',
  };
};

const WIDTHS = new Set(['sidebar', 'changes']);

/** The keys of `after` that differ from `before`, widths beyond SLACK_PX. */
const changedKeys = (before, after) =>
  Object.keys(before).filter((key) =>
    WIDTHS.has(key) ? Math.abs(after[key] - before[key]) > SLACK_PX : after[key] !== before[key],
  );

/**
 * `group(name, run, { leaves })` for the walk: runs `run` if `wants(name)`,
 * then checks that the layout, once settled, is as `run` found it but for
 * the keys in `leaves`.
 */
export function layoutGuard({ inPage, check }, wants) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // A panel still easing reads mid-way: the layout counts once two reads agree.
  const settled = async () => {
    let last = await inPage(shellLayout);
    for (let i = 0; i < SETTLE_TRIES; i++) {
      await sleep(SETTLE_MS);
      const next = await inPage(shellLayout);
      if (changedKeys(last, next).length === 0) return next;
      last = next;
    }
    return last;
  };

  return async function group(name, run, { leaves = [] } = {}) {
    if (!wants(name)) return;
    const before = await settled();
    await run();
    const after = await settled();
    const changed = changedKeys(before, after).filter((key) => !leaves.includes(key));
    const what = changed.map((key) => `${key} ${before[key]} → ${after[key]}`).join(', ');
    check(
      changed.length === 0,
      `${name}: leaves the layout as it found it${what ? ` (${what})` : ''}`,
    );
  };
}
