// The commit graph's rows from the keyboard (F1): a listbox with one Tab stop
// (`lib/treeNav`'s roving model, as `Tree`). Tab reaches the rows, the arrow
// keys and Home/End move along them, Enter does what a click does (selects
// the commit and opens its detail; again on it, closes it), and keyboard focus
// shows the focus ring. Keys go through CDP's Input domain as trusted events,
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
  const list = document.querySelector('[role=listbox][aria-label=Commits]');
  const rows = list ? [...list.querySelectorAll('[role=option]')] : [];
  const focus = document.activeElement;
  const row = rows.indexOf(focus);
  const style = focus && getComputedStyle(focus);
  return {
    rows: rows.length,
    row,
    inList: Boolean(list?.contains(focus)),
    // A control inside a row, and whose row.
    innerOf: focus && focus !== list ? rows.findIndex((r) => r !== focus && r.contains(focus)) : -1,
    ring: row >= 0 && focus.matches(':focus-visible') && style.outlineStyle === 'solid',
    selected: rows.findIndex((r) => r.getAttribute('aria-selected') === 'true'),
    tabStops: rows.filter((r) => r.tabIndex === 0).length,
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
      `commit graph: Tab reaches the first row, the list's one Tab stop (${said(reached)})`,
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

    // Tab from the row leaves it for its own controls or the list's end, never
    // for another row's.
    await key('Tab');
    const out = await state();
    check(
      out.row === -1 && (out.innerOf === 1 || !out.inList),
      `commit graph: Tab from a row goes to its own badges and links, then out (${said(out)})`,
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
    () => document.querySelectorAll('[role=listbox][aria-label=Commits] [role=option]').length >= 4,
  );
  try {
    if (check(shown, 'commit graph: opens with its rows as a listbox of options')) await walk();
  } finally {
    await show(false);
    await until(() => !document.querySelector('[role=listbox][aria-label=Commits]'));
  }
}
