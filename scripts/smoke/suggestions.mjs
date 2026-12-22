// Completion lists (`useSuggestionField` under `SuggestionMenu`),
// which the Node tests cannot reach (no DOM there): cdp.mjs calls it with its
// page helpers. In the app, the `/` list of New task's context prompt, over
// the two commands the fixture gives the user's Claude Code config; in the
// gallery, the reply composer's @mentions inside a modal (`Mentions` in
// app/gallery/sections/Mentions.tsx), which counts its cancels. The task
// selected before stays selected, through the load back from the gallery.
//
// Keys, text and presses go through CDP's Input domain, so they are trusted
// events with the browser's own focus and click rules.

import { sleep } from '../instance/process.mjs';

const KEYS = {
  Escape: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 },
  Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' },
  Tab: { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 },
  Backspace: { key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 },
  ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 },
  Space: { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' },
};
/** Longer than a dialog's close: a dialog still there is staying. */
const STAY_MS = 800;
const FIELD = 'textarea[aria-label="Context prompt"]';
const COMMANDS = 'Skills and commands';
const REPLY = '[role=dialog][aria-label="Reply with mentions"]';
const REPLY_FIELD = `${REPLY} textarea`;
const PEOPLE = 'People on this PR';

/** In the page: what `field` and its list (labelled `label`) show. */
function fieldState(field, label) {
  const el = document.querySelector(field);
  if (!el) return null;
  const list = document.querySelector(`[role=listbox][aria-label="${label}"]`);
  const rows = [...(list?.querySelectorAll('[role=option]') ?? [])];
  // The label's first word, past any leading mark (an Avatar).
  const name = (r) => r.lastElementChild.innerText.trim().split(/\s/)[0];
  return {
    text: el.value,
    open: !!list,
    rows: rows.map(name),
    active: rows.filter((r) => r.getAttribute('aria-selected') === 'true').map(name),
    // What a screen reader hears: the row the field's active descendant
    // names, in the list the field says it controls.
    named: (() => {
      const row = document.getElementById(el.getAttribute('aria-activedescendant') ?? '');
      const controls = el.getAttribute('aria-controls');
      return row && list && controls === list.id && list.contains(row) ? name(row) : null;
    })(),
    ownsEscape: el.getAttribute('data-owns-escape'),
    focused: document.activeElement === el,
    dialog: !!el.closest('[role=dialog]'),
    // The gallery's reply dialog counts its cancels.
    cancels: document.querySelector('[data-cancels]')?.dataset.cancels,
  };
}

/** In the page: the centre of `selector`. */
function centre(selector) {
  const r = document.querySelector(selector)?.getBoundingClientRect();
  return r?.width ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null;
}

/**
 * @param {object} t the smoke run's helpers
 * @param {(method: string, params?: object) => Promise<any>} t.send CDP
 * @param {(fn: Function, ...args: any[]) => Promise<any>} t.inPage
 * @param {(fn: Function, ...args: any[]) => Promise<any>} t.until
 * @param {(ok: unknown, what: string) => boolean} t.check
 * @param {(path: string | null) => Promise<void>} t.navigate loads `path` (null: reloads), resolved once loaded
 */
export async function suggestionChecks({ send, inPage, until, check, navigate }) {
  async function key(name) {
    const { text, ...k } = KEYS[name];
    await send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', text, ...k });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...k });
  }
  const type = (text) => send('Input.insertText', { text });
  /** Click the centre of `selector`, once the page has had the release. */
  async function clickOn(selector) {
    const point = await until(centre, selector);
    if (!point) throw new Error(`no ${selector} to click`);
    await inPage(() => {
      window.__released = false;
      document.addEventListener('pointerup', () => (window.__released = true), {
        capture: true,
        once: true,
      });
    });
    for (const type of ['mousePressed', 'mouseReleased'])
      await send('Input.dispatchMouseEvent', {
        type,
        ...point,
        button: 'left',
        buttons: 1,
        clickCount: 1,
      });
    await until(() => window.__released);
  }
  // The field the checks are on: the context prompt, then the reply.
  let on = [FIELD, COMMANDS];
  const state = () => inPage(fieldState, ...on);
  /** The state once `ok(state, ...args)` holds (run in the page, so `ok` takes
   *  what it needs as `args`), else the last one read. */
  async function stateWhen(ok, ...args) {
    await until(
      `(f, l, ...a) => { const s = (${fieldState})(f, l); return s && (${ok})(s, ...a); }`,
      ...on,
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

  // On the selected task's own project: New task on another one selects that
  // project, which deselects the task.
  const selected = await inPage(() => {
    const { activeTaskId, activeProjectId } = window.__dashSmoke.useProjects.getState();
    document
      .querySelector(`[role=treeitem][data-key="p:${activeProjectId}"] [aria-label="New task"]`)
      ?.click();
    return activeTaskId;
  });
  const opened = await until(() =>
    [...document.querySelectorAll('[role=dialog]')].some((d) => d.innerText.includes('New task')),
  );
  if (!opened) return check(false, 'suggestions: New task opens');
  // From the keyboard, as a person would: Space on the fold's trigger, Tab into the field.
  await inPage(() =>
    [...document.querySelectorAll('[role=dialog] button')]
      .find((b) => b.innerText.trim().startsWith('Context prompt'))
      ?.focus(),
  );
  await key('Space');
  await key('Tab');
  // Typed while the fold still has no height, Chromium leaves the caret at 0
  // (before the text); from the fold's first frame on it doesn't. No person
  // types that fast, so the checks wait for the fold to finish opening.
  const unfolded = await until((f) => {
    const el = document.querySelector(f);
    const grid = el?.closest('.collapse-grid');
    return (
      document.activeElement === el &&
      grid?.querySelector(':scope > [data-state=open]') &&
      grid.getAnimations().length === 0
    );
  }, FIELD);
  if (!unfolded)
    return check(false, 'suggestions: Space unfolds the context prompt, Tab enters it');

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
      s.named === rows[0] &&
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
      down.named === rows[1] &&
      back.active[0] === rows[0] &&
      wrapped.active[0] === rows.at(-1) &&
      (await state()).active[0] === rows[1];
    return [
      ok,
      { down: down.active, named: down.named, back: back.active, wrapped: wrapped.active },
    ];
  });

  await test('Enter picks the active row and keeps the dialog open', async () => {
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
        ![...document.querySelectorAll('[role=dialog]')].some((d) =>
          d.innerText.includes('New task'),
        ),
    );
    return [closed, closed ? 'closed' : 'still open'];
  });

  // ── The reply composer's @mentions, in the gallery ──
  await navigate('/?gallery');
  await until(() =>
    [...document.querySelectorAll('button')].some(
      (b) => b.innerText.trim() === 'Open reply dialog',
    ),
  );
  // The gallery pins its menus and popover open; the mention list is then the one popover.
  await inPage(() => {
    const pin = document.querySelector('[aria-label="Pin overlays open"]');
    if (pin?.getAttribute('aria-checked') === 'true') pin.click();
  });
  await until(() => !document.querySelector('[data-radix-popper-content-wrapper]'));
  await inPage(() =>
    [...document.querySelectorAll('button')]
      .find((b) => b.innerText.trim() === 'Open reply dialog')
      .click(),
  );
  on = [REPLY_FIELD, PEOPLE];
  if (!(await stateWhen((s) => s.focused)))
    return check(false, 'suggestions: the reply field opens focused');

  await test('Esc on an open @mention list closes it, keeps the text and not the draft', async () => {
    await type('@a');
    const shown = await stateWhen((s) => s.open);
    await key('Escape');
    await stateWhen((s) => !s.open);
    await sleep(STAY_MS);
    const escaped = await state();
    const ok =
      JSON.stringify(shown.rows) === '["alice","alfred"]' &&
      escaped?.dialog &&
      !escaped.open &&
      escaped.text === '@a' &&
      escaped.focused &&
      escaped.cancels === '0';
    return [ok, { shown, escaped }];
  });

  await test('with the list closed, Esc cancels the draft', async () => {
    await key('Escape');
    const s = await stateWhen((s) => s.cancels === '1');
    return [s.cancels === '1' && s.text === '@a', s];
  });

  await test('a press in the field, which moves its caret, leaves the list open', async () => {
    await type(' @al');
    const shown = await stateWhen((s) => s.open);
    await clickOn(REPLY_FIELD);
    // A list closed by the press would be gone well within this.
    await sleep(STAY_MS);
    const pressed = await state();
    const ok = shown.open && pressed.open && pressed.focused && pressed.text === shown.text;
    return [ok, pressed];
  });

  await test('a press on the list heading leaves focus in the field, and Esc closes the list', async () => {
    await stateWhen((s) => s.open);
    // The heading over the list.
    await clickOn('[data-radix-popper-content-wrapper] > * > :first-child:not([role=listbox])');
    const pressed = await state();
    await key('Escape');
    const escaped = await stateWhen((s) => !s.open);
    await sleep(STAY_MS);
    const after = await state();
    const ok =
      pressed.open && pressed.focused && !escaped.open && after.cancels === '1' && after.dialog;
    return [ok, { pressed, after }];
  });

  await test('with focus forced into the list, Esc closes it and hands focus back to the field', async () => {
    await type(' @b');
    await stateWhen((s) => s.open);
    await inPage(() => document.querySelector('[data-radix-popper-content-wrapper] > *').focus());
    await key('Escape');
    await stateWhen((s) => !s.open);
    await sleep(STAY_MS);
    const closed = await state();
    // The next Esc is the field's: it cancels the draft (the second cancel), the dialog stays.
    await key('Escape');
    const cancelled = await stateWhen((s) => s.cancels === '2');
    const ok =
      !closed.open &&
      closed.focused &&
      closed.dialog &&
      closed.cancels === '1' &&
      cancelled.cancels === '2' &&
      cancelled.dialog;
    return [ok, { closed, cancelled }];
  });

  await navigate('/');
  // The task once the lists have loaded, not the stored id alone.
  const activeTask = () => {
    const { selectActiveTask, useProjects } = window.__dashSmoke;
    return selectActiveTask(useProjects.getState())?.id ?? null;
  };
  await until(activeTask);
  const after = await inPage(activeTask);
  check(
    selected && after === selected,
    `suggestions: the task selected before is selected after the gallery (${selected}, then ${after})`,
  );
}
