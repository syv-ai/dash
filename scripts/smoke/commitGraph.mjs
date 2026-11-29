// The commit graph's rows from the keyboard (F1): a list whose items' subject
// buttons share one Tab stop (`lib/treeNav`'s roving model, as `Tree`). Tab
// reaches a subject, the arrow keys and Home/End move along them, Enter does
// what a click does (selects the commit and opens its detail; again on it,
// closes it), keyboard focus shows the focus ring, and Tab from a subject
// reaches its own row's badge and links only. Keys go through CDP's Input domain as trusted events,
// so `:focus-visible` is the browser's own. Run on the fixture's first project.

const KEYS = {
  Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' },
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
  const style = focus && getComputedStyle(focus);
  return {
    rows: rows.length,
    row,
    inList: Boolean(list?.contains(focus)),
    // A badge or link with the focus, and whose row.
    innerOf: row === -1 ? rows.findIndex((r) => r.contains(focus)) : -1,
    ring: row >= 0 && focus.matches(':focus-visible') && style.outlineStyle === 'solid',
    selected: subjects.findIndex((b) => b?.getAttribute('aria-expanded') === 'true'),
    tabStops: subjects.filter((b) => b?.tabIndex === 0).length,
    detail: Boolean(document.querySelector('[aria-label="Close details"]')),
  };
}

/**
 * @param {object} t the smoke run's helpers
 * @param {(method: string, params?: object) => Promise<any>} t.send CDP
 * @param {(fn: Function, ...args: any[]) => Promise<any>} t.inPage
 * @param {(fn: Function, ...args: any[]) => Promise<any>} t.until
 * @param {(ok: unknown, what: string) => boolean} t.check
 */
export async function commitGraphChecks({ send, inPage, until, check }) {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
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
    check(reached.ring, `commit graph: the focused row shows the focus ring (${said(reached)})`);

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
    // data loses it, and the focus moves to the list's Tab stop, not the page.
    await inPage(() =>
      document.querySelector('[role=list][aria-label=Commits] button[data-key]')?.focus(),
    );
    await key('ArrowDown');
    await key('ArrowDown');
    const gone = await inPage(async () => {
      const { useProjects } = await import('/state/projects/index.ts');
      const { commitGraph } = await import('/features/git/resources.ts');
      const { activeProjectId, projects } = useProjects.getState();
      const cwd = projects.find((p) => p.id === activeProjectId)?.path;
      const hash = document.activeElement?.dataset.key;
      const data = cwd && commitGraph.get(cwd).data;
      if (!data || !hash) return null;
      commitGraph.set(cwd, {
        ...data,
        commits: data.commits.filter((c) => c.commit.hash !== hash),
      });
      return hash;
    });
    await sleep(200);
    const kept = await state();
    check(
      gone && kept.rows === 3 && kept.row >= 0 && kept.tabStops === 1,
      `commit graph: when the focused commit goes, the focus moves to the Tab stop (${said(kept)})`,
    );
  }

  const show = (open) =>
    inPage(
      (o) =>
        import('/features/git/index.ts').then(({ useGit }) =>
          useGit.getState().setShowCommitGraph(o),
        ),
      open,
    );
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
