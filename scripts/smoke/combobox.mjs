// The issue picker's interactive behaviour, which the Node
// tests cannot reach (no DOM there): cdp.mjs calls it with its page helpers.
// The gallery's picker section holds "Search issues…" over five issues with
// #412 picked, "Search work items…" whose search fails, and an "Open picker
// dialog" button for "Search dialog issues…" inside a dialog's form, which
// counts its submits (data-submits). Each search
// answers after 300ms; the picker waits 400ms after a keystroke.
//
// Keys, text and presses go through CDP's Input domain, so they are trusted
// events with the browser's own focus and click rules.

const KEYS = {
  Escape: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 },
  Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' },
  Backspace: { key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 },
};
/** Past the keystroke wait and the search's answer. */
const SEARCH_MS = 1200;
/** Longer than a dialog's close: a dialog still there is staying. */
const STAY_MS = 800;
/** Past the list's entry: what a person's next press would wait at least. */
const SETTLE_MS = 500;
const CMD = 4; // CDP's modifier bits
const CTRL = 2;
/** A row of the open list. */
const ROW = '[data-radix-popper-content-wrapper] :is([role=menuitemcheckbox], [cmdk-item])';

/** In the page: what the picker whose field shows `placeholder` shows. */
function pickerState(placeholder) {
  const field = document.querySelector(`input[placeholder="${placeholder}"]`);
  if (!field) return null;
  // The pinned gallery overlays are off (see `fresh`), so the one open popover is the list.
  const list = document.querySelector('[data-radix-popper-content-wrapper] > [data-layer]');
  const rows = [...(list?.querySelectorAll('[role=menuitemcheckbox], [cmdk-item]') ?? [])];
  const text = (el) => el.innerText.replace(/\s+/g, ' ').trim();
  // The picker: the widest box around the field that holds no other field.
  let picker = field;
  while (picker.parentElement?.querySelectorAll('input').length === 1)
    picker = picker.parentElement;
  return {
    open: !!list,
    rows: rows.map(text),
    // A picked row says so itself; its tick is only a look.
    checked: rows
      .filter(
        (r) => r.getAttribute('aria-checked') === 'true' && !r.querySelector('[role=checkbox]'),
      )
      .map(text),
    active: rows.filter((r) => r.getAttribute('data-selected') === 'true').map(text),
    line: list && rows.length === 0 ? text(list) : null,
    chips: [...picker.querySelectorAll('button[title=Remove]')].map(text),
    spinning: !!field.parentElement.querySelector('svg.lucide-loader-circle'),
    focused: document.activeElement === field,
    // What the field tells assistive tech: cmdk's own says "expanded" always.
    expanded: field.getAttribute('aria-expanded'),
    controls: field.hasAttribute('aria-controls'),
    dialog: !!field.closest('[role=dialog]'),
  };
}

/** In the page: the centre of `selector` (the first whose text is `name`, if given), in view. */
function centre(selector, name) {
  const el = [...document.querySelectorAll(selector)].find(
    (e) => name == null || e.innerText.replace(/\s+/g, ' ').trim().startsWith(name),
  );
  if (!el) return null;
  const box = el.getBoundingClientRect();
  if (box.bottom > innerHeight || box.top < 0) el.scrollIntoView({ block: 'center' });
  const r = el.getBoundingClientRect();
  return r.width ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null;
}

/**
 * @param {object} t the smoke run's helpers
 * @param {(method: string, params?: object) => Promise<any>} t.send CDP
 * @param {(fn: Function, ...args: any[]) => Promise<any>} t.inPage
 * @param {(fn: Function, ...args: any[]) => Promise<any>} t.until
 * @param {(ok: unknown, what: string) => boolean} t.check
 * @param {(path: string | null) => Promise<void>} t.navigate loads `path` (null: reloads), resolved once loaded
 */
export async function comboboxChecks({ send, inPage, until, check, navigate }) {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  async function key(name, modifiers = 0) {
    const { text, ...k } = KEYS[name];
    await send('Input.dispatchKeyEvent', {
      type: text ? 'keyDown' : 'rawKeyDown',
      text,
      modifiers,
      ...k,
    });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', modifiers, ...k });
  }
  const type = (text) => send('Input.insertText', { text });
  async function clickAt(point) {
    for (const type of ['mousePressed', 'mouseReleased'])
      await send('Input.dispatchMouseEvent', {
        type,
        ...point,
        button: 'left',
        buttons: 1,
        clickCount: 1,
      });
  }
  async function clickOn(selector, name) {
    const point = await until(centre, selector, name);
    if (!point) throw new Error(`no ${selector} "${name ?? ''}" to click`);
    await clickAt(point);
  }
  const field = (placeholder) => `input[placeholder="${placeholder}"]`;
  const state = (placeholder) => inPage(pickerState, placeholder);
  /** The state once `ok(state, arg)` holds (run in the page, so it sees only `arg`), else the last one read. */
  async function stateWhen(placeholder, ok, arg) {
    await until(
      `(p, a) => { const s = (${pickerState})(p); return s && (${ok})(s, a); }`,
      placeholder,
      arg,
    );
    return state(placeholder);
  }
  /** Empty the focused field, as select-all and Backspace would. */
  async function clear() {
    await inPage(() => document.activeElement.select?.());
    await key('Backspace');
  }

  async function fresh() {
    await navigate('/?gallery');
    await until((sel) => !!document.querySelector(sel), field('Search issues…'));
    // The gallery pins its menus and popover open; the picker's list is then the one popover.
    await inPage(() => {
      const pin = document.querySelector('[aria-label="Pin overlays open"]');
      if (pin?.getAttribute('aria-checked') === 'true') pin.click();
    });
    await until(() => !document.querySelector('[data-radix-popper-content-wrapper]'));
  }

  /** One check: `body` returns [ok, what it saw]; a throw fails it. */
  async function test(name, body) {
    let ok;
    let seen;
    try {
      [ok, seen] = await body();
    } catch (error) {
      ok = false;
      seen = `threw: ${error.message}`;
    }
    check(ok, `combobox: ${name} (${typeof seen === 'string' ? seen : JSON.stringify(seen)})`);
  }

  const ISSUES = 'Search issues…';
  const ALL = [
    '#412 Primitives on Radix',
    '#398 Shell starts slowly',
    '#377 Dark theme contrast',
    '#351 Terminal loses its selection',
    '#340 Theme the scrollbars',
  ];

  await fresh();

  await test('focusing the field opens the list, searching, then on the recent items', async () => {
    await clickOn(field(ISSUES));
    const searching = await stateWhen(ISSUES, (s) => s.open);
    const loaded = await stateWhen(ISSUES, (s) => s.rows.length > 0);
    const ok =
      searching.open &&
      searching.focused &&
      searching.spinning &&
      searching.line === 'Searching…' &&
      JSON.stringify(loaded.rows) === JSON.stringify(ALL) &&
      JSON.stringify(loaded.checked) === JSON.stringify([ALL[0]]) &&
      !loaded.spinning;
    return [ok, { searching, loaded }];
  });

  await test('typing filters the list', async () => {
    await type('theme');
    await sleep(SEARCH_MS);
    const s = await state(ISSUES);
    return [JSON.stringify(s.rows) === JSON.stringify([ALL[2], ALL[4]]) && s.open, s];
  });

  await test('a search that matches nothing says No results', async () => {
    await type('zzz');
    await sleep(SEARCH_MS);
    const s = await state(ISSUES);
    return [s.open && s.rows.length === 0 && s.line === 'No results', s];
  });

  await test('a click on a row picks it and keeps the list open; a second unpicks it', async () => {
    await clear();
    await sleep(SEARCH_MS);
    await clickOn(ROW, '#398');
    const picked = await stateWhen(ISSUES, (s) => s.chips.length === 2);
    await clickOn(ROW, '#398');
    const unpicked = await stateWhen(ISSUES, (s) => s.chips.length === 1);
    const ok =
      picked.open &&
      picked.focused &&
      unpicked.focused &&
      JSON.stringify(picked.chips) === JSON.stringify(['#412', '#398']) &&
      picked.checked.includes(ALL[1]) &&
      unpicked.open &&
      JSON.stringify(unpicked.chips) === JSON.stringify(['#412']) &&
      !unpicked.checked.includes(ALL[1]);
    return [ok, { picked, unpicked }];
  });

  await test('arrows move through the list, Enter ticks and unticks the active row', async () => {
    // From wherever the pointer left the active row.
    const from = await state(ISSUES);
    const at = ALL.indexOf(from.active[0]);
    const next = ALL[at + 1];
    await key('ArrowDown');
    const moved = await stateWhen(ISSUES, (s, was) => s.active[0] !== was, from.active[0]);
    await key('Enter');
    const ticked = await stateWhen(ISSUES, (s) => s.chips.length === 2);
    await key('Enter');
    const unticked = await stateWhen(ISSUES, (s) => s.chips.length === 1);
    const ok =
      at >= 0 &&
      at < ALL.length - 1 &&
      moved.active[0] === next &&
      ticked.open &&
      ticked.focused &&
      ticked.checked.includes(next) &&
      ticked.chips[1] === next.split(' ')[0] &&
      unticked.open &&
      JSON.stringify(unticked.chips) === JSON.stringify(['#412']);
    return [ok, { from: from.active, moved: moved.active, ticked, unticked }];
  });

  await test('after a search the top match is active, and Enter ticks it', async () => {
    await type('dark');
    const found = await stateWhen(ISSUES, (s) => s.rows.length === 1);
    await key('Enter');
    const ticked = await stateWhen(ISSUES, (s) => s.chips.length === 2);
    await clear();
    await stateWhen(ISSUES, (s, n) => s.rows.length === n, ALL.length);
    const ok =
      found.active[0] === ALL[2] &&
      JSON.stringify(ticked.chips) === JSON.stringify(['#412', '#377']) &&
      ticked.focused;
    return [ok, { found, ticked }];
  });

  await test('with the list closed Enter ticks nothing', async () => {
    await key('Escape');
    await stateWhen(ISSUES, (s) => !s.open);
    await key('Enter');
    await sleep(SETTLE_MS);
    const s = await state(ISSUES);
    return [!s.open && JSON.stringify(s.chips) === JSON.stringify(['#412', '#377']), s];
  });

  await test('Esc closes the list and the field keeps the focus; a click on it reopens it', async () => {
    await clickOn(field(ISSUES));
    await stateWhen(ISSUES, (s) => s.open);
    await key('Escape');
    const escaped = await stateWhen(ISSUES, (s) => !s.open);
    await clickOn(field(ISSUES));
    const clicked = await stateWhen(ISSUES, (s) => s.open);
    await key('Escape');
    await stateWhen(ISSUES, (s) => !s.open);
    const ok =
      !escaped.open &&
      escaped.focused &&
      escaped.expanded === 'false' &&
      !escaped.controls &&
      clicked.open &&
      clicked.expanded === 'true' &&
      clicked.controls;
    return [ok, { escaped, clicked }];
  });

  await test("a chip's × removes it", async () => {
    await clickOn(`button[title=Remove]`, '#412');
    const s = await stateWhen(ISSUES, (s) => s.chips.length === 1);
    return [JSON.stringify(s.chips) === JSON.stringify(['#377']), s];
  });

  await test('a click outside closes the list', async () => {
    await clickOn(field(ISSUES));
    const opened = await stateWhen(ISSUES, (s) => s.open);
    // Left of the field, in its section's padding: the list, as wide as the
    // field and above or below it, never covers it.
    const at = await inPage((sel) => {
      const input = document.querySelector(sel);
      const box = input.getBoundingClientRect();
      return {
        x: input.closest('section').getBoundingClientRect().left + 4,
        y: box.top + box.height / 2,
      };
    }, field(ISSUES));
    // Radix listens for a press outside from a setTimeout(0) after the list
    // mounts: one task later, a press is seen.
    await inPage(() => new Promise((resolve) => setTimeout(resolve, 0)));
    await clickAt(at);
    const s = await stateWhen(ISSUES, (s) => !s.open);
    return [opened.open && !s.open, s];
  });

  await test('a failed search says why', async () => {
    const WORK = 'Search work items…';
    await clickOn(field(WORK));
    const s = await stateWhen(WORK, (s) => s.line && s.line !== 'Searching…');
    await key('Escape');
    return [s.open && s.line === 'Azure DevOps answered 401: sign in again.', s];
  });

  await test("in a form, Enter is the list's only once a row is made active, and ⌘Enter submits", async () => {
    const IN = 'Search dialog issues…';
    const submits = () =>
      inPage(() => Number(document.querySelector('[data-submits]').dataset.submits));
    const mod = (await inPage(() => navigator.platform.includes('Mac'))) ? CMD : CTRL;
    await clickOn('button', 'Open picker dialog');
    if (!(await until((sel) => !!document.querySelector(`[role=dialog] ${sel}`), field(IN))))
      return [false, 'no dialog'];
    const seen = {};
    // Fresh focus, still searching: no rows, Enter is the form's.
    await clickOn(field(IN));
    seen.loading = await stateWhen(IN, (s) => s.open);
    await key('Enter');
    seen.afterLoading = await submits();
    // The recent list's first row is active, but nobody chose it.
    seen.recent = await stateWhen(IN, (s) => s.rows.length > 0);
    await key('Enter');
    seen.afterRecent = await submits();
    // An arrow chooses a row: Enter ticks it, and doesn't submit.
    await key('ArrowDown');
    await key('Enter');
    seen.ticked = await stateWhen(IN, (s) => s.chips.length === 1);
    seen.afterTick = await submits();
    // A typed query whose answer hasn't landed: the rows shown answer the
    // last one, so a chosen row's Enter waits (no tick, no submit).
    await type('theme');
    await key('ArrowDown');
    await key('Enter');
    seen.stale = await state(IN);
    seen.afterStale = await submits();
    seen.themed = await stateWhen(IN, (s) => s.rows.length === 2);
    // No rows: Enter is the form's, an arrow before it or not.
    await type('zzz');
    await stateWhen(IN, (s) => s.line === 'No results');
    await key('ArrowDown');
    await key('Enter');
    seen.afterNone = await submits();
    // Closed (Esc): the form's.
    await clear();
    await stateWhen(IN, (s) => s.rows.length > 0);
    await key('Escape');
    await stateWhen(IN, (s) => !s.open);
    await key('Enter');
    seen.afterEsc = await submits();
    // ⌘Enter from a chosen row of the open list: the form's, no tick.
    await clickOn(field(IN));
    await stateWhen(IN, (s) => s.rows.length > 0);
    await key('ArrowDown');
    await key('Enter', mod);
    seen.modEnter = await state(IN);
    seen.afterMod = await submits();
    await key('Escape');
    await stateWhen(IN, (s) => !s.open);
    await key('Escape');
    const closed = await until(() => !document.querySelector('[role=dialog]'));
    const ok =
      seen.loading.line === 'Searching…' &&
      seen.afterLoading === 1 &&
      seen.recent.chips.length === 0 &&
      seen.afterRecent === 2 &&
      seen.ticked.open &&
      seen.afterTick === 2 &&
      JSON.stringify(seen.stale.chips) === JSON.stringify(seen.ticked.chips) &&
      seen.afterStale === 2 &&
      JSON.stringify(seen.themed.chips) === JSON.stringify(seen.ticked.chips) &&
      seen.afterNone === 3 &&
      seen.afterEsc === 4 &&
      JSON.stringify(seen.modEnter.chips) === JSON.stringify(seen.ticked.chips) &&
      seen.afterMod === 5 &&
      closed;
    return [ok, seen];
  });

  await test('in a dialog a pick keeps the list, Esc closes the list and leaves the dialog', async () => {
    const IN = 'Search dialog issues…';
    await clickOn('button', 'Open picker dialog');
    if (!(await until((sel) => !!document.querySelector(`[role=dialog] ${sel}`), field(IN))))
      return [false, 'no dialog'];
    await clickOn(field(IN));
    await stateWhen(IN, (s) => s.rows.length > 0);
    await clickOn(ROW, '#351');
    const picked = await stateWhen(IN, (s) => s.chips.length === 1);
    await key('Escape');
    await sleep(STAY_MS);
    const escaped = await state(IN);
    await key('Escape');
    const closed = await until(() => !document.querySelector('[role=dialog]'));
    const ok =
      picked.open &&
      picked.dialog &&
      picked.focused &&
      escaped.focused &&
      JSON.stringify(picked.chips) === JSON.stringify(['#351']) &&
      !escaped.open &&
      escaped.dialog &&
      closed;
    return [ok, { picked, escaped, closed }];
  });
}
