// The `/` list of New task's context prompt (`useSuggestionField` under
// `SuggestionMenu`, UI plan U6b), which the Node tests cannot reach (no DOM
// there): cdp.mjs calls it with its page helpers. The fixture gives the user's
// Claude Code config two commands, so the list has rows.
//
// Keys and text go through CDP's Input domain, so they are trusted events
// with the browser's own focus rules.

const KEYS = {
  Escape: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 },
  Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' },
  Tab: { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 },
  Backspace: { key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 },
  ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 },
};
/** Longer than a dialog's close: a dialog still there is staying. */
const STAY_MS = 800;
/** Past an Expandable's opening (`--motion-calm`). */
const FOLD_MS = 500;
const FIELD = 'textarea[aria-label="Context prompt"]';

/** In the page: what the context prompt and its list show. */
function promptState(field) {
  const el = document.querySelector(field);
  if (!el) return null;
  const list = document.querySelector('[role=listbox][aria-label="Skills and commands"]');
  const rows = [...(list?.querySelectorAll('[role=option]') ?? [])];
  const name = (r) => r.innerText.trim().split(/\s/)[0];
  return {
    text: el.value,
    open: !!list,
    rows: rows.map(name),
    active: rows.filter((r) => r.getAttribute('aria-selected') === 'true').map(name),
    ownsEscape: el.getAttribute('data-owns-escape'),
    focused: document.activeElement === el,
    dialog: !!el.closest('[role=dialog]'),
  };
}

/**
 * @param {object} t the smoke run's helpers
 * @param {(method: string, params?: object) => Promise<any>} t.send CDP
 * @param {(fn: Function, ...args: any[]) => Promise<any>} t.inPage
 * @param {(fn: Function, ...args: any[]) => Promise<any>} t.until
 * @param {(ok: unknown, what: string) => boolean} t.check
 */
export async function suggestionChecks({ send, inPage, until, check }) {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  async function key(name) {
    const { text, ...k } = KEYS[name];
    await send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', text, ...k });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...k });
  }
  const type = (text) => send('Input.insertText', { text });
  const state = () => inPage(promptState, FIELD);
  /** The state once `ok(state, ...args)` holds (run in the page, so `ok` takes
   *  what it needs as `args`), else the last one read. */
  async function stateWhen(ok, ...args) {
    await until(
      `(f, ...a) => { const s = (${promptState})(f); return s && (${ok})(s, ...a); }`,
      FIELD,
      ...args,
    );
    return state();
  }
  /** Empty the field, as select-all and Backspace would. */
  async function clear() {
    await inPage((f) => document.querySelector(f).select(), FIELD);
    await key('Backspace');
    await stateWhen((s) => s.text === '' && !s.open);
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
    check(ok, `suggestions: ${name} (${typeof seen === 'string' ? seen : JSON.stringify(seen)})`);
  }

  await inPage(() => document.querySelector('[aria-label="New task"]')?.click());
  const opened = await until(() =>
    [...document.querySelectorAll('[role=dialog]')].some((d) => d.innerText.includes('New task')),
  );
  if (!opened) return check(false, 'suggestions: New task opens');
  await inPage(() =>
    [...document.querySelectorAll('[role=dialog] button')]
      .find((b) => b.innerText.trim().startsWith('Context prompt'))
      ?.click(),
  );
  if (!(await until((f) => !!document.querySelector(f), FIELD)))
    return check(false, 'suggestions: the context prompt unfolds');
  // Past the fold's opening: a field focused mid-fold reports its caret at 0.
  await sleep(FOLD_MS);
  await inPage((f) => document.querySelector(f).focus(), FIELD);

  let rows = [];
  await test('typing / lists the commands, the first active, and the field owns Esc', async () => {
    await type('/');
    const s = await stateWhen((s) => s.rows.length > 0);
    rows = s.rows;
    const ok =
      s.open &&
      s.focused &&
      rows.length >= 2 &&
      rows.every((r) => r.startsWith('/')) &&
      s.active[0] === rows[0] &&
      s.ownsEscape === 'true';
    return [ok, s];
  });

  await test('arrows move the active row and wrap round', async () => {
    await key('ArrowDown');
    const down = await stateWhen((s, row) => s.active[0] === row, rows[1]);
    await key('ArrowUp');
    const back = await stateWhen((s, row) => s.active[0] === row, rows[0]);
    await key('ArrowUp');
    const wrapped = await stateWhen((s, row) => s.active[0] === row, rows.at(-1));
    await key('ArrowDown');
    await stateWhen((s, row) => s.active[0] === row, rows[0]);
    await key('ArrowDown');
    const ok =
      down.active[0] === rows[1] &&
      back.active[0] === rows[0] &&
      wrapped.active[0] === rows.at(-1) &&
      (await state()).active[0] === rows[1];
    return [ok, { down: down.active, back: back.active, wrapped: wrapped.active }];
  });

  await test('Enter picks the active row and leaves the dialog', async () => {
    await key('Enter');
    await stateWhen((s) => !s.open);
    await sleep(STAY_MS);
    const after = await state();
    return [after.text === `${rows[1]} ` && after.dialog && after.focused && !after.open, after];
  });

  await test('Tab picks the active row', async () => {
    await clear();
    await type('/');
    await stateWhen((s) => s.open);
    await key('Tab');
    const s = await stateWhen((s) => !s.open);
    return [s.text === `${rows[0]} ` && s.focused, s];
  });

  await test('Esc closes the list and not the dialog, and keeps the text', async () => {
    await clear();
    const partial = rows[1].slice(0, 3);
    await type(partial);
    const shown = await stateWhen((s) => s.open);
    await key('Escape');
    await stateWhen((s) => !s.open);
    await sleep(STAY_MS);
    const escaped = await state();
    const ok =
      shown.ownsEscape === 'true' &&
      escaped?.dialog &&
      !escaped.open &&
      escaped.text === partial &&
      escaped.focused &&
      escaped.ownsEscape === 'false';
    return [ok, { shown, escaped }];
  });

  await test('with the list closed, Esc closes the dialog', async () => {
    await key('Escape');
    const closed = await until(
      () =>
        ![...document.querySelectorAll('[role=dialog]')].some((d) => d.innerText.includes('New task')),
    );
    return [closed, closed ? 'closed' : 'still open'];
  });
}
