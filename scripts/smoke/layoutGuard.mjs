// The shell's layout around each check group of the walk: a group that leaves
// a sidebar narrower, the list column folded, another task active or an editor
// open fails under its own name, rather than a later group failing far from
// the cause. A group that changes the layout by design names what it changes
// and what it leaves there (`leaves`).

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
 * the list column beside every task's editor.
 */
const shell = () => {
  const width = (id) =>
    Math.round(document.getElementById(id)?.getBoundingClientRect().width ?? -1);
  const { selectActiveTask, useEditors, useLayout, useListFold, useProjects } = window.__dashSmoke;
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
    },
  };
};

const WIDTHS = new Set(['sidebar', 'changes']);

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
        : 'leaves the layout as it found it',
  };
}

/**
 * `group(name, run, { leaves })` for the walk: runs `run` if `wants(name)`,
 * then judges the layout it left, once settled, against the one it found.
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

  return async function group(name, run, { leaves } = {}) {
    if (!wants(name)) return;
    const before = await settled(`before ${name}`);
    await run();
    const after = await settled(`after ${name}`);
    if (!before || !after) return;
    const { ok, says } = judge(before, after, leaves);
    check(ok, `${name}: ${says}`);
  };
}
