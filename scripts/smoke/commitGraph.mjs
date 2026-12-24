// The commit graph's rows from the keyboard: a list whose items' subject
// buttons share one Tab stop (`lib/treeNav`'s roving model, as `Tree`). Tab
// reaches a subject, the arrow keys and Home/End move along them, Enter does
// what a click does (selects the commit and opens its detail; again on it,
// closes it), keyboard focus shows the row's focus wash, and Tab from a subject
// reaches its own row's badge and links only. Keys go through CDP's Input domain as trusted events,
// so `:focus-visible` is the browser's own. Run on the fixture's first project.

import { sleep } from '../instance/process.mjs';

const KEYS = {
  Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' },
  Space: { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' },
  Tab: { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 },
  ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 },
  Home: { key: 'Home', code: 'Home', windowsVirtualKeyCode: 36 },
  End: { key: 'End', code: 'End', windowsVirtualKeyCode: 35 },
};

/** Where the focus is against the graph's rows. */
function focusState() {
  const list = document.querySelector('[role=list][aria-label=Commits]');
  const rows = list ? [...list.querySelectorAll('[role=listitem]')] : [];
  // Each row's subject: its button, which the arrows move between.
  const subjects = rows.map((r) => r.querySelector('button[data-key]'));
  const focus = document.activeElement;
  const row = subjects.indexOf(focus);
  // The subject is the row's stretched button: the row draws its focus, a
  // wash (its ::before, faded in) and no ring.
  const host = focus?.closest('.stretch-host');
  const style = host && getComputedStyle(host);
  const wash = host && getComputedStyle(host, '::before');
  return {
    rows: rows.length,
    row,
    inList: Boolean(list?.contains(focus)),
    // A badge or link with the focus, and whose row.
    innerOf: row === -1 ? rows.findIndex((r) => r.contains(focus)) : -1,
    washed:
      row >= 0 &&
      focus.matches(':focus-visible') &&
      wash?.opacity === '1' &&
      style?.outlineStyle === 'none' &&
      getComputedStyle(focus).outlineStyle === 'none',
    selected: subjects.findIndex((b) => b?.getAttribute('aria-expanded') === 'true'),
    tabStops: subjects.filter((b) => b?.tabIndex === 0).length,
    detail: Boolean(document.querySelector('[aria-label="Close details"]')),
  };
}

/** In the page: drop the commit `which` names from the graph's data, as an
 *  amend or a rebase would ('focused': the focused subject's; 'stop': the
 *  Tab stop's). Returns its hash and the focus events the removal
 *  dispatched, by type and whether they named where the focus went. */
async function dropCommit(which) {
  const { commitGraph, useProjects } = window.__dashSmoke;
  const { activeProjectId, projects } = useProjects.getState();
  const cwd = projects.find((p) => p.id === activeProjectId)?.path;
  const data = cwd && commitGraph.get(cwd).data;
  const row =
    which === 'focused'
      ? document.activeElement
      : document.querySelector('[role=list][aria-label=Commits] button[data-key][tabindex="0"]');
  const hash = row?.dataset.key;
  if (!data || !hash) return null;
  const events = [];
  const log = (e) => events.push(`${e.type}:${e.relatedTarget ? 'element' : 'none'}`);
  document.addEventListener('focusout', log, true);
  document.addEventListener('blur', log, true);
  commitGraph.set(cwd, { ...data, commits: data.commits.filter((c) => c.commit.hash !== hash) });
  await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 50)));
  document.removeEventListener('focusout', log, true);
  document.removeEventListener('blur', log, true);
  return { hash, events };
}

/**
 * @param {object} t the smoke run's helpers
 * @param {(method: string, params?: object) => Promise<any>} t.send CDP
 * @param {(fn: Function, ...args: any[]) => Promise<any>} t.inPage
 * @param {(fn: Function, ...args: any[]) => Promise<any>} t.until
 * @param {(ok: unknown, what: string) => boolean} t.check
 */
export async function commitGraphChecks({ send, inPage, until, check }) {
  async function key(name) {
    const { text, ...k } = KEYS[name];
    await send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', text, ...k });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...k });
    await sleep(150);
  }
  const state = () => inPage(focusState);
  const said = (v) => JSON.stringify(v);

  // The checks on the open graph.
  async function walk() {
    // From the dialog's start, Tab walks in: the first stop inside the list is a
    // row, not a badge or link of a row above the tab stop.
    await inPage(() => document.querySelector('[role=dialog]')?.focus());
    let reached = await state();
    for (let i = 0; i < 12 && !reached.inList; i++) {
      await key('Tab');
      reached = await state();
    }
    check(
      reached.row === 0 && reached.tabStops === 1,
      `commit graph: Tab reaches the first row's subject, the list's one Tab stop (${said(reached)})`,
    );
    // Past the wash's fade (duration-quick).
    await sleep(400);
    const washed = await state();
    check(
      washed.washed,
      `commit graph: the focused row shows the focus wash, no ring (${said(washed)})`,
    );

    await key('ArrowDown');
    await key('ArrowDown');
    const down = await state();
    await key('ArrowUp');
    const up = await state();
    await key('End');
    const end = await state();
    await key('Home');
    const home = await state();
    check(
      down.row === 2 && up.row === 1 && end.row === end.rows - 1 && home.row === 0,
      `commit graph: ↓ ↑ End Home move the focus along the rows (${said([down.row, up.row, end.row, home.row])})`,
    );
    check(
      down.selected === -1 && down.tabStops === 1,
      `commit graph: the arrows move the focus only, and the Tab stop with it (${said(down)})`,
    );

    await key('ArrowDown');
    await key('Enter');
    const picked = await until(() =>
      Boolean(document.querySelector('[aria-label="Close details"]')),
    );
    const entered = await state();
    check(
      picked && entered.selected === 1 && entered.row === 1,
      `commit graph: Enter selects the row and opens its detail, as a click does (${said(entered)})`,
    );
    await key('Enter');
    const closed = await until(() => !document.querySelector('[aria-label="Close details"]'));
    check(closed, 'commit graph: Enter on the selected row closes its detail, as a click does');

    // Space is the list's too: on a row that is a button, the browser would
    // click it again on the key's release; the list's keydown keeps it once.
    await key('Space');
    const spaced = await until(() =>
      Boolean(document.querySelector('[aria-label="Close details"]')),
    );
    await sleep(300);
    const once = await state();
    check(
      spaced && once.detail && once.selected === 1,
      `commit graph: Space opens the row's detail once, not again on its release (${said(once)})`,
    );
    await key('Space');
    await until(() => !document.querySelector('[aria-label="Close details"]'));

    // A press anywhere on a row but its badge and links is its subject's
    // (the subject is `stretched`): its date's, by hit test.
    const pressed = await inPage(() => {
      const row = document.querySelector('[role=list][aria-label=Commits] [role=listitem]');
      const subject = row?.querySelector('button[data-key]');
      const date = row?.lastElementChild;
      if (!subject || !date) return null;
      const r = date.getBoundingClientRect();
      return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === subject;
    });
    check(pressed, "commit graph: a press on a row's date is its subject's");

    // Tab from a subject: the second row has no badge (and the fixture no
    // links), so it leaves the list; the first row's task badge takes it.
    await key('Tab');
    const out = await state();
    await inPage(() =>
      document.querySelector('[role=list][aria-label=Commits] button[data-key]')?.focus(),
    );
    await key('Tab');
    const badge = await state();
    check(
      out.row === -1 && !out.inList && badge.innerOf === 0,
      `commit graph: Tab from a subject reaches its own row's badge, never another row's (${said([out, badge])})`,
    );

    // The focused commit goes (an amend or a rebase under it): the graph's
    // data loses it, and the focus moves to the commit now in its place (the
    // third row), not the page. What Chromium dispatches as the focused node
    // is removed (blur and focusout, no relatedTarget) is recorded too.
    await inPage(() =>
      document.querySelector('[role=list][aria-label=Commits] button[data-key]')?.focus(),
    );
    await key('ArrowDown');
    await key('ArrowDown');
    const gone = await inPage(dropCommit, 'focused');
    await sleep(200);
    const kept = await state();
    check(
      gone && kept.rows === 3 && kept.row === 2 && kept.tabStops === 1,
      `commit graph: when the focused commit goes, the focus moves to the commit now in its place (${said({ kept, removalEvents: gone?.events })})`,
    );

    // Focus left the list first (to the page): a commit going then takes
    // nothing back to the list. (The dialog's focus trap may take it to the
    // dialog itself as nodes go; that is Radix's, not the list's.)
    await key('ArrowDown');
    const before = await inPage(() => {
      document.activeElement?.blur();
      return document.activeElement === document.body;
    });
    const left = await inPage(dropCommit, 'stop');
    await sleep(200);
    const after = await state();
    check(
      before && left && after.rows === 2 && !after.inList,
      `commit graph: a commit going after the focus left the list doesn't pull it back (${said({ before, left, after })})`,
    );
  }

  const show = (open) =>
    inPage((o) => {
      const { useGit, useProjects } = window.__dashSmoke;
      const { openCommitGraph, closeCommitGraph } = useGit.getState();
      if (o) openCommitGraph(useProjects.getState().activeProjectId);
      else closeCommitGraph();
    }, open);
  await show(true);
  // The fixture's projects have four commits each.
  const shown = await until(
    () => document.querySelectorAll('[role=list][aria-label=Commits] [role=listitem]').length >= 4,
  );
  try {
    if (check(shown, 'commit graph: opens with its rows as a list of items')) await walk();
  } finally {
    await show(false);
    await until(() => !document.querySelector('[role=list][aria-label=Commits]'));
  }
}
