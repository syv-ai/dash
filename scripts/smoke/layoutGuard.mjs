// The shell's layout around each check group of the walk: a group that leaves
// a sidebar narrower, the list column folded, another task active or an editor
// open fails under its own name, rather than a later group failing far from
// the cause. A group that changes the layout by design names what it changes
// and what it leaves there (`leaves`); one that works from the project list
// says so (`fromProjects`), and is not run without it.

const SETTLE_MS = 300;
const SETTLE_TRIES = 30;
/** Two widths this close are the same; a panel's sub-pixel rounding moves. */
const SLACK_PX = 2;

/** In `leaves`: the group changes this key, to no value a run can name (a width the fonts decide). */
export const CHANGED = Symbol('changed');

/**
 * In the page: what the shell shows (`layout`), and the planned motion it is
 * in (`motion`, else null). Widths in CSS px; `editor` is the active task's,
 * `none`, `hidden` (folded) or `shown`; `listFolded` the remembered fold of
 * the list column beside every task's editor, `sidebarCollapsed` the app
 * sidebar's.
 */
export const shell = () => {
  const width = (id) =>
    Math.round(document.getElementById(id)?.getBoundingClientRect().width ?? -1);
  const { selectActiveTask, useEditors, useLayout, useListFold, useProjects, useSettings } =
    window.__dashSmoke;
  const task = selectActiveTask(useProjects.getState());
  const editor = task ? useEditors.getState().byCwd[task.path] : undefined;
  return {
    motion: useLayout.getState().motionPhase,
    layout: {
      sidebar: width('sidebar'),
      changes: width('changes'),
      task: task?.id ?? null,
      editor: !editor ? 'none' : editor.hidden ? 'hidden' : 'shown',
      listFolded: useListFold.getState().listFolded,
      sidebarCollapsed: useSettings.getState().sidebarCollapsed,
    },
  };
};

const WIDTHS = new Set(['sidebar', 'changes']);
/** What `leaves` may name: `shell`'s layout. */
const KEYS = new Set([...WIDTHS, 'task', 'editor', 'listFolded', 'sidebarCollapsed']);

const same = (key, a, b) => (WIDTHS.has(key) ? Math.abs(a - b) <= SLACK_PX : a === b);

const sameLayout = (a, b) => Object.keys(a).every((key) => same(key, a[key], b[key]));

/**
 * Whether a group that found `before` and left `after` did as its `leaves`
 * says, and the line that says so. A key declared with a value must end at it,
 * wherever it started (which task a group starts on depends on the groups run
 * before it); one declared `CHANGED` must have changed; any other must not.
 */
export function judge(before, after, leaves = {}) {
  const moved = [];
  const wrong = [];
  for (const key of Object.keys(before)) {
    const kept = same(key, before[key], after[key]);
    const step = `${key} ${before[key]} → ${after[key]}`;
    if (!kept) moved.push(step);
    if (!(key in leaves)) {
      if (!kept) wrong.push(`${step}, not declared`);
    } else if (leaves[key] === CHANGED) {
      if (kept) wrong.push(`${key} declared to change, still ${after[key]}`);
    } else if (!same(key, after[key], leaves[key])) {
      wrong.push(`${step}, declared to end at ${leaves[key]}`);
    }
  }
  if (wrong.length > 0) return { ok: false, says: `leaves the layout: ${wrong.join('; ')}` };
  return {
    ok: true,
    says:
      moved.length > 0
        ? `changes the layout only as declared (${moved.join(', ')})`
        : `leaves the layout as it found it (${JSON.stringify(after)})`,
  };
}

/**
 * `group(name, run, { leaves, fromProjects })` for the walk: runs `run` if
 * `wants(name)`, then judges the layout it left, once settled, against the one
 * it found. A `fromProjects` group finding the app sidebar on its rail, which
 * lists no projects, fails once and is not run.
 */
export function layoutGuard({ inPage, check }, wants) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // A panel still easing reads mid-way: the layout counts once no motion is
  // planned and two reads agree.
  const settled = async (when) => {
    let last = await inPage(shell);
    for (let i = 0; i < SETTLE_TRIES; i++) {
      await sleep(SETTLE_MS);
      const next = await inPage(shell);
      if (next.motion === null && sameLayout(last.layout, next.layout)) return next.layout;
      last = next;
    }
    check(
      false,
      `${when}: the layout did not settle within ${(SETTLE_MS * SETTLE_TRIES) / 1000} s (${JSON.stringify(last)})`,
    );
    return null;
  };

  return async function group(name, run, { leaves = {}, fromProjects = false } = {}) {
    const unknown = Object.keys(leaves).filter((key) => !KEYS.has(key));
    if (unknown.length > 0)
      throw new Error(`${name}: leaves names no such key: ${unknown.join(', ')}`);
    if (!wants(name)) return;
    const before = await settled(`before ${name}`);
    if (fromProjects && before?.sidebarCollapsed) {
      check(
        false,
        `${name}: not run, as it works from the project list and the app sidebar was left on its rail before it`,
      );
      return;
    }
    await run();
    const after = await settled(`after ${name}`);
    if (!before || !after) return;
    const { ok, says } = judge(before, after, leaves);
    check(ok, `${name}: ${says}`);
  };
}
