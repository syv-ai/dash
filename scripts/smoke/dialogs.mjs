// The dialog checks of the smoke run (UI plan U3a): what a dialog, a confirm
// and the things inside them do with real keys, presses and focus. They run in
// a browser because Node has no DOM: vitest here has no DOM environment, and
// what they pin (Radix's layers, focus scopes, pointer-events, animationend)
// only a browser does. Most drive the gallery's live dialog (`Dialogs` in
// app/gallery/Gallery.tsx) by its labels and read what happened from its log
// line; What's new runs in the app.
//
// Keys and presses go through CDP's Input domain, so they are trusted events
// with the browser's own focus and click rules, at CSS-pixel coordinates.

/** Longer than a close's exit (`--motion-calm`) and its fallback: a dialog still there is staying. */
const STAY_MS = 800;
const TITLE = 'Dialog behaviours';

/**
 * The dialog (or alertdialog) whose text holds `title`, else null. Defined in
 * the page too (on every document, below), so a function run there calls it.
 */
function dialogEl(title, role) {
  // `role` crosses to the page as JSON, where a missing one is null, not undefined.
  return (
    [...document.querySelectorAll(`[role=${role ?? 'dialog'}]`)].find((d) =>
      d.innerText.includes(title),
    ) ?? null
  );
}

/**
 * @param {object} t the smoke run's helpers
 * @param {(method: string, params?: object) => Promise<any>} t.send CDP
 * @param {(fn: Function, ...args: any[]) => Promise<any>} t.inPage
 * @param {(fn: Function, ...args: any[]) => Promise<any>} t.until
 * @param {(ms: number, fn: Function, ...args: any[]) => Promise<any>} t.within
 * @param {(ok: unknown, what: string) => boolean} t.check
 * @param {string} t.origin
 */
export async function dialogChecks({ send, inPage, until, within, check, origin }) {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  // A new document's script runs only with the Page domain on.
  await send('Page.enable');
  const {
    result: { identifier },
  } = await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `window.dialogEl = ${dialogEl};`,
  });

  // ── Input ──
  const KEYS = {
    Escape: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 },
    Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' },
  };
  async function key(name) {
    const { text, ...k } = KEYS[name];
    await send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', text, ...k });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...k });
  }
  const mouse = (type, { x, y }, button = 'left') =>
    send('Input.dispatchMouseEvent', {
      type,
      x,
      y,
      button,
      buttons: button === 'left' ? 1 : 2,
      clickCount: 1,
    });
  async function clickAt(point, button) {
    await mouse('mousePressed', point, button);
    await mouse('mouseReleased', point, button);
  }
  /** Press at `from`, move to `to` in steps, release there. */
  async function drag(from, to) {
    await mouse('mousePressed', from);
    for (let i = 1; i <= 5; i++) {
      const at = { x: from.x + ((to.x - from.x) * i) / 5, y: from.y + ((to.y - from.y) * i) / 5 };
      await send('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        ...at,
        button: 'left',
        buttons: 1,
      });
    }
    await mouse('mouseReleased', to);
  }
  /**
   * The centre of the control named `label` (its text, aria-label, title or <label>),
   * inside the last `scope` whose text holds `holding`.
   */
  const centreOf = (label, [scope, holding] = ['body', '']) =>
    until(
      (l, s, h) => {
        const root = [...document.querySelectorAll(s)]
          .filter((e) => e.innerText.includes(h))
          .at(-1);
        const el = [
          ...(root?.querySelectorAll(
            'button, [role=switch], [role=menuitem], input, textarea, [tabindex]',
          ) ?? []),
        ].find(
          (c) =>
            c.innerText?.trim() === l ||
            c.getAttribute('aria-label') === l ||
            c.getAttribute('title') === l ||
            [...(c.labels ?? [])].some((label) => label.innerText.trim() === l),
        );
        if (!el) return null;
        const box = el.getBoundingClientRect();
        if (box.bottom > innerHeight || box.top < 0) el.scrollIntoView({ block: 'center' });
        const r = el.getBoundingClientRect();
        return r.width ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null;
      },
      label,
      scope,
      holding,
    );
  async function clickOn(label, scope, button) {
    const point = await centreOf(label, scope);
    if (!point) throw new Error(`no "${label}" to click`);
    await clickAt(point, button);
  }
  /** Focus the control whose text is `label`, as a Tab to it would. */
  const focusOn = (label) =>
    until((l) => {
      const el = [...document.querySelectorAll('button, [tabindex]')].find(
        (c) => c.innerText?.trim() === l,
      );
      el?.focus();
      return Boolean(el) && document.activeElement === el;
    }, label);
  /** Whether the focus is on the control whose text is `label`. */
  const hasFocus = (label) => until((l) => document.activeElement?.innerText?.trim() === l, label);

  // ── Page state ──
  /** Whether the dialog (or alertdialog) whose text holds `title` is up. */
  const dialogWith = (title, role) => inPage((t, r) => Boolean(dialogEl(t, r)), title, role);
  const shows = (title, role) => until((t, r) => Boolean(dialogEl(t, r)), title, role);
  const gone = (title, role) => until((t, r) => !dialogEl(t, r), title, role);
  const log = () => inPage(() => document.querySelector('[data-gallery-log]')?.innerText ?? '');
  const logged = (what) =>
    until((w) => document.querySelector('[data-gallery-log]')?.innerText.includes(w), what);
  /** How many log entries are `what`. */
  const times = async (what) => (await log()).split(' · ').filter((e) => e === what).length;
  /** Still open once a close would have finished. */
  async function stays(title, role) {
    await sleep(STAY_MS);
    return dialogWith(title, role);
  }
  const SCOPE = ['[role=dialog]', TITLE];
  /** The confirm is up and has the focus (its layer then hears Esc). */
  const confirmUp = () =>
    until(() => document.querySelector('[role=alertdialog]')?.contains(document.activeElement));
  const BACKDROP = { x: 4, y: 4 };

  async function fresh() {
    await send('Page.navigate', { url: `${origin}/?gallery` });
    await until(() =>
      [...document.querySelectorAll('button')].some((b) => b.innerText.trim() === 'Open dialog'),
    );
  }
  async function openFixture() {
    await fresh();
    await clickOn('Open dialog');
    return shows(TITLE);
  }

  /** One check: a fresh gallery, `body` returning whether it held; a throw fails it. */
  async function test(name, body) {
    let ok;
    try {
      ok = await body();
    } catch (error) {
      ok = false;
      name = `${name} (threw: ${error.message})`;
    }
    check(ok, `dialog: ${name}`);
  }

  await send('Emulation.setEmulatedMedia', { features: [] });

  await test('Esc closes the top dialog only', async () => {
    if (!(await openFixture())) return false;
    await clickOn('Open nested', SCOPE);
    if (!(await shows('Nested dialog'))) return false;
    await key('Escape');
    const nestedShut = await gone('Nested dialog');
    const firstStays = await stays(TITLE);
    await key('Escape');
    return (
      nestedShut && firstStays && (await gone(TITLE)) && (await log()).includes('nested closed')
    );
  });

  await test('Esc inside an open popover closes the popover and leaves the dialog', async () => {
    if (!(await openFixture())) return false;
    await clickOn('Open popover', SCOPE);
    const shown = (want) =>
      until(
        (w) =>
          [...document.querySelectorAll('p')].some(
            (p) => p.innerText === 'A popover in a dialog',
          ) === w,
        want,
      );
    if (!(await shown(true))) return false;
    await key('Escape');
    return (await shown(false)) && (await stays(TITLE));
  });

  await test('canClose false ignores Esc and the overlay click', async () => {
    if (!(await openFixture())) return false;
    await clickOn('Hold open', SCOPE);
    await key('Escape');
    const escHeld = await stays(TITLE);
    await clickAt(BACKDROP);
    const clickHeld = await stays(TITLE);
    await clickOn('Hold open', SCOPE);
    await clickAt(BACKDROP);
    return escHeld && clickHeld && (await gone(TITLE));
  });

  await test('a press on the card released on the backdrop leaves it open', async () => {
    if (!(await openFixture())) return false;
    const card = await inPage((t) => {
      const h = dialogEl(t).querySelector('h2').getBoundingClientRect();
      return { x: h.x + h.width / 2, y: h.y + h.height / 2 };
    }, TITLE);
    await drag(card, BACKDROP);
    return stays(TITLE);
  });

  await test('opening moves focus into the dialog; closing returns it to the opener', async () => {
    if (!(await openFixture())) return false;
    const inside = await until((t) => dialogEl(t)?.contains(document.activeElement), TITLE);
    await key('Escape');
    if (!(await gone(TITLE))) return false;
    return inside && until(() => document.activeElement?.innerText?.trim() === 'Open dialog');
  });

  /**
   * The menu `menu` opens has gone, the dialog has the focus, and once Esc
   * closes it the focus is on `opener`.
   */
  async function returnsTo(menu, opener) {
    if (!(await shows(TITLE))) return false;
    const inside = await until(
      (m, t) =>
        ![...document.querySelectorAll('[role=menu]')].some((el) => el.innerText.includes(m)) &&
        dialogEl(t)?.contains(document.activeElement),
      menu,
      TITLE,
    );
    await key('Escape');
    if (!(await gone(TITLE))) return false;
    return Boolean(inside) && Boolean(await hasFocus(opener));
  }

  await test('a dialog opened from a menu item returns focus to the menu trigger', async () => {
    await fresh();
    // A press opens the menu without focusing its trigger.
    await clickOn('Dialog menu');
    await clickOn('Open from menu');
    return returnsTo('Open from menu', 'Dialog menu');
  });

  await test('a dialog opened from a keyboard-opened menu returns focus to the trigger', async () => {
    await fresh();
    if (!(await focusOn('Dialog menu'))) return false;
    await key('Enter');
    if (!(await hasFocus('Open from menu'))) return false;
    await key('Enter');
    return returnsTo('Open from menu', 'Dialog menu');
  });

  await test('a dialog opened from a context menu returns focus to the right-clicked row', async () => {
    await fresh();
    if (!(await focusOn('Open dialog'))) return false;
    await clickOn('Dialog row', undefined, 'right');
    await clickOn('Open from context menu');
    return returnsTo('Open from context menu', 'Dialog row');
  });

  await test('Done during the exit of an Esc: canClose asked and closed logged once', async () => {
    if (!(await openFixture())) return false;
    await key('Escape');
    // Done calls the close path itself; the press lands on it while the exit runs.
    const point = await centreOf('Done', SCOPE);
    const onDone = await inPage(
      (t, p) =>
        Boolean(dialogEl(t)) &&
        document.elementFromPoint(p.x, p.y)?.closest('button')?.innerText.trim() === 'Done',
      TITLE,
      point,
    );
    await clickAt(point);
    if (!onDone || !(await gone(TITLE))) return false;
    await sleep(STAY_MS);
    return (await times('asked')) === 1 && (await times('closed')) === 1;
  });

  await test('useModalClose runs the exit before onClose', async () => {
    if (!(await openFixture())) return false;
    await clickOn('Done', SCOPE);
    const exiting = await inPage((t) => {
      const d = dialogEl(t);
      if (!d) return null;
      const style = getComputedStyle(d.parentElement);
      return {
        animation: style.animationName,
        duration: style.animationDuration,
        closed: document.querySelector('[data-gallery-log]').innerText.includes('closed'),
      };
    }, TITLE);
    const ran = exiting?.animation === 'fadeOut' && exiting.duration === '0.32s' && !exiting.closed;
    return ran && (await gone(TITLE)) && Boolean(await logged('closed'));
  });

  await test('under reduced motion a close unmounts at once', async () => {
    await send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
    });
    try {
      if (!(await openFixture())) return false;
      await clickOn('Done', SCOPE);
      return within(
        300,
        (t) =>
          !dialogEl(t) && document.querySelector('[data-gallery-log]').innerText.includes('closed'),
        TITLE,
      );
    } finally {
      await send('Emulation.setEmulatedMedia', { features: [] });
    }
  });

  await test('a confirm over a dialog takes focus and Enter confirms', async () => {
    if (!(await openFixture())) return false;
    await clickOn('Ask', SCOPE);
    // On its confirm button, so Enter is the button's own.
    const focused = await until(
      () =>
        dialogEl('Discard changes?', 'alertdialog')?.contains(document.activeElement) &&
        document.activeElement.innerText === 'Discard',
    );
    await key('Enter');
    return (
      focused &&
      Boolean(await logged('confirmed')) &&
      (await gone('Discard changes?', 'alertdialog')) &&
      (await stays(TITLE)) &&
      Boolean(await until(() => document.activeElement?.innerText?.trim() === 'Ask'))
    );
  });

  await test('an outside click leaves a confirm open', async () => {
    if (!(await openFixture())) return false;
    await clickOn('Ask', SCOPE);
    if (!(await confirmUp())) return false;
    await clickAt(BACKDROP);
    const held = await stays('Discard changes?', 'alertdialog');
    return held && !(await log()).includes('cancelled');
  });

  await test('Esc cancels a confirm', async () => {
    if (!(await openFixture())) return false;
    await clickOn('Ask', SCOPE);
    if (!(await confirmUp())) return false;
    await key('Escape');
    return (
      Boolean(await logged('cancelled')) &&
      (await gone('Discard changes?', 'alertdialog')) &&
      (await stays(TITLE))
    );
  });

  /**
   * Esc, in the page, on what takes the focus as it lands in the layer whose
   * text holds `text`. Radix's Esc reaches a new layer only a render after it
   * opens, and the focus is in it before then: CDP's keys can't be timed into
   * that gap, an Esc sent as the focus arrives always is. `sentEsc` tells
   * whether it went.
   */
  const escOnArrival = (text) =>
    inPage((t) => {
      window.__escSent = false;
      document.addEventListener(
        'focusin',
        function onArrival(e) {
          if (!e.target.closest('[data-layer]')?.innerText.includes(t)) return;
          document.removeEventListener('focusin', onArrival, true);
          window.__escSent = true;
          e.target.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
          );
        },
        true,
      );
    }, text);
  const sentEsc = () => inPage(() => window.__escSent);

  await test('Esc as a confirm takes the focus cancels the confirm, not the dialog under it', async () => {
    if (!(await openFixture())) return false;
    await escOnArrival('Discard changes?');
    await clickOn('Ask', SCOPE);
    return (
      Boolean(await logged('cancelled')) &&
      (await gone('Discard changes?', 'alertdialog')) &&
      (await stays(TITLE)) &&
      (await sentEsc()) &&
      !(await log()).includes('asked')
    );
  });

  await test('Esc as a popover in a dialog takes the focus leaves the dialog open', async () => {
    if (!(await openFixture())) return false;
    await escOnArrival('A popover in a dialog');
    await clickOn('Open popover', SCOPE);
    return (await stays(TITLE)) && (await sentEsc()) && !(await log()).includes('asked');
  });

  await test('Esc in a field that owns it leaves the dialog open', async () => {
    if (!(await openFixture())) return false;
    await clickOn('Owns Esc', SCOPE);
    await key('Escape');
    const owned = await stays(TITLE);
    await clickOn('Comment', SCOPE);
    await key('Escape');
    return owned && (await stays(TITLE));
  });

  await test("a toast's Copy works while a dialog is open and leaves it open", async () => {
    if (!(await openFixture())) return false;
    await clickOn('Toast', SCOPE);
    await clickOn('Copy', ['[data-sonner-toaster]', 'Fixture failed']);
    return Boolean(await logged('copied')) && (await stays(TITLE));
  });

  await test('a Movable inside a dialog takes a click', async () => {
    if (!(await openFixture())) return false;
    await clickOn('Moved button', SCOPE);
    return Boolean(await logged('movable')) && (await stays(TITLE));
  });

  await test("a pick that asks the app's confirm() gives the focus back to the select", async () => {
    await fresh();
    // By the pointer, which opens Radix's select without focusing its trigger.
    await clickOn('Effort');
    await clickOn('Low', ['[role=listbox]', 'Low']);
    if (!(await confirmUp())) return false;
    // Answered once the list is gone: until then its own exit can still hand
    // the focus to the trigger, after the confirm's close.
    const listGone = () =>
      ![...document.querySelectorAll('[role=listbox]')].some((l) => l.innerText.includes('Low'));
    if (!(await until(listGone))) return false;
    await sleep(STAY_MS);
    await key('Enter');
    return (
      Boolean(await logged('restarted')) &&
      (await gone('Restart the session to switch?', 'alertdialog')) &&
      Boolean(
        await until(() => document.activeElement === document.querySelector('[aria-label=Effort]')),
      )
    );
  });

  // ── The delete dialog: the gallery's "Delete task" (DeleteTaskModal on a
  // worktree task whose branch is not Dash's, so two options; its delete
  // takes DELETE_MS, then logs the options and closes, as the app's does). ──
  const DELETE = 'Delete task?';
  const DELETE_MS = 1500;
  /** The delete dialog's options and buttons, or null when it is not up. */
  const deleteState = () =>
    inPage((t) => {
      const d = dialogEl(t);
      if (!d) return null;
      const button = (name) => {
        const b = [...d.querySelectorAll('button')].find(
          (e) => (e.getAttribute('aria-label') ?? e.innerText.trim()) === name,
        );
        // The ✕ is an IconButton: aria-disabled, so its tooltip still shows.
        return b ? { disabled: b.disabled || b.getAttribute('aria-disabled') === 'true' } : null;
      };
      const confirm = d.querySelector('footer button:last-child');
      return {
        options: [...d.querySelectorAll('[role=checkbox]')].map((c) => ({
          label: c.closest('label')?.innerText.trim(),
          checked: c.getAttribute('aria-checked'),
          disabled: c.disabled,
        })),
        confirm: { text: confirm?.innerText.trim(), disabled: confirm?.disabled },
        cancel: button('Cancel'),
        close: button('Close'),
      };
    }, DELETE);
  async function openDelete() {
    await fresh();
    await clickOn('Delete task');
    return shows(DELETE);
  }

  await test('each delete option is a checkbox with its note, on by default', async () => {
    if (!(await openDelete())) return false;
    const { options } = await deleteState();
    await key('Escape');
    return (
      (await gone(DELETE)) &&
      JSON.stringify(options) ===
        JSON.stringify([
          {
            label: 'Delete the worktree folder .claude/worktrees/theme-scrollbars',
            checked: 'true',
            disabled: false,
          },
          { label: 'Delete the local branch theme-scrollbars', checked: 'true', disabled: false },
        ])
    );
  });

  await test('Esc closes the delete dialog and gives the focus back to its opener', async () => {
    if (!(await openDelete())) return false;
    await key('Escape');
    return (await gone(DELETE)) && Boolean(await hasFocus('Delete task'));
  });

  await test('switching the task under the delete dialog resets its choices, A → B → A, and keeps the dialog', async () => {
    if (!(await openDelete())) return false;
    const scope = ['[role=dialog]', DELETE];
    await clickOn('Delete the local branch theme-scrollbars', scope);
    const state = () =>
      inPage((t) => {
        const d = dialogEl(t);
        return {
          same: d?.dataset.smokeMark === 'a',
          subject: d?.querySelector('header p')?.innerText,
          checked: [...(d?.querySelectorAll('[role=checkbox]') ?? [])].map((c) =>
            c.getAttribute('aria-checked'),
          ),
        };
      }, DELETE);
    // Marked, so a remount (a new element) shows.
    await inPage((t) => (dialogEl(t).dataset.smokeMark = 'a'), DELETE);
    const edited = await state();
    const swap = () => inPage(() => window.dispatchEvent(new Event('gallery:switch-delete-task')));
    await swap();
    await sleep(200);
    const onB = await state();
    await swap();
    await sleep(200);
    const backOnA = await state();
    await key('Escape');
    const defaults = JSON.stringify(['true', 'true']);
    return (
      (await gone(DELETE)) &&
      JSON.stringify(edited.checked) === JSON.stringify(['true', 'false']) &&
      onB.subject === 'Shell starts slowly' &&
      JSON.stringify(onB.checked) === defaults &&
      backOnA.subject === 'Theme the scrollbars' &&
      JSON.stringify(backOnA.checked) === defaults &&
      onB.same &&
      backOnA.same
    );
  });

  await test('a delete in flight holds its dialog, then deletes with the options chosen', async () => {
    if (!(await openDelete())) return false;
    await clickOn('Delete the local branch theme-scrollbars', ['[role=dialog]', DELETE]);
    await clickOn('Delete', ['[role=dialog]', DELETE]);
    const running = await until(
      (t) => dialogEl(t)?.querySelector('footer button:last-child')?.innerText.includes('Deleting'),
      DELETE,
    );
    const busy = await deleteState();
    await key('Escape');
    const held = await stays(DELETE);
    const off = { disabled: true };
    return (
      running &&
      held &&
      JSON.stringify([busy.confirm, busy.cancel, busy.close]) ===
        JSON.stringify([{ text: 'Deleting…', disabled: true }, off, off]) &&
      busy.options.every((o) => o.disabled) &&
      Boolean(
        await within(
          DELETE_MS + 2000,
          () => !dialogEl('Delete task?') && document.querySelector('[data-gallery-log]').innerText,
        ),
      ) &&
      (await log()).includes(
        'deleted {"deleteWorktreeDir":true,"deleteLocalBranch":false,"deleteRemoteBranch":false}',
      ) &&
      !(await log()).includes('delete closed')
    );
  });

  // What's new, in the app: the dev server serves the renderer from its root.
  await send('Page.navigate', { url: `${origin}/` });
  await until(
    () => document.querySelectorAll('[role=tree][aria-label=Projects] [role=treeitem]').length,
  );
  const WHATS_NEW = 'What’s new in Dash';
  const openWhatsNew = async () => {
    await inPage(() =>
      import('/features/notifications/index.ts').then(({ openWhatsNew: open }) => open('0.25.0')),
    );
    return shows(WHATS_NEW);
  };
  /**
   * The app's own focus has landed (a task's terminal takes it as it
   * attaches): on an element, unchanged for half a second; at most 5s.
   */
  async function focusSettled() {
    const deadline = Date.now() + 5000;
    let since = Date.now();
    while (Date.now() < deadline) {
      const same = await inPage(() => {
        const was = window.__focusSeen;
        window.__focusSeen = document.activeElement;
        return was === document.activeElement && document.activeElement !== document.body;
      });
      if (!same) since = Date.now();
      else if (Date.now() - since >= 500) return;
      await sleep(100);
    }
  }
  /** Focus Settings, where each confirm below must give the focus back. */
  const focusSettings = () =>
    inPage(() => {
      const settings = document.querySelector('[aria-label=Settings]');
      settings?.focus();
      return document.activeElement === settings;
    });
  const settingsFocused = () =>
    until(() => document.activeElement === document.querySelector('[aria-label=Settings]'));
  await test("the app's confirm(): Enter answers true, a confirm right after keeps it, and focus goes back", async () => {
    await focusSettled();
    const opener = await focusSettings();
    await inPage(() =>
      import('/platform/index.ts').then(({ confirm }) => {
        window.__answers = [];
        confirm({ message: 'First smoke ask?', confirmLabel: 'Yes' }).then((a) =>
          window.__answers.push(['first', a]),
        );
      }),
    );
    if (!(await confirmUp())) return false;
    await key('Enter');
    // Within the first one's exit, which still has the focus: the second
    // returns it to the first's opener.
    const fading = await inPage(() =>
      import('/platform/index.ts').then(({ confirm }) => {
        const first = Boolean(dialogEl('First smoke ask?', 'alertdialog'));
        confirm({ message: 'Second smoke ask?', confirmLabel: 'Yes' }).then((a) =>
          window.__answers.push(['second', a]),
        );
        return first;
      }),
    );
    if (!(await shows('Second smoke ask?', 'alertdialog'))) return false;
    if (!(await confirmUp())) return false;
    await key('Escape');
    if (!(await gone('Second smoke ask?', 'alertdialog'))) return false;
    const answers = await until(() => window.__answers.length === 2 && window.__answers);
    return (
      opener &&
      fading &&
      JSON.stringify(answers) ===
        JSON.stringify([
          ['first', true],
          ['second', false],
        ]) &&
      !(await dialogWith('First smoke ask?', 'alertdialog')) &&
      Boolean(await settingsFocused())
    );
  });

  await test("a confirm() that replaces an unanswered one gives the focus back to the first's opener", async () => {
    const opener = await focusSettings();
    const ask = (which) =>
      inPage(
        (w) =>
          import('/platform/index.ts').then(({ confirm }) => {
            confirm({ message: `Replaced smoke ask (${w})?`, confirmLabel: 'Yes' }).then((a) =>
              window.__answers.push([w, a]),
            );
          }),
        which,
      );
    await inPage(() => void (window.__answers = []));
    await ask('first');
    if (!(await confirmUp())) return false;
    // Unanswered, with its button focused: the second replaces it in one commit.
    await ask('second');
    if (!(await shows('Replaced smoke ask (second)?', 'alertdialog'))) return false;
    if (!(await confirmUp())) return false;
    await key('Escape');
    if (!(await gone('Replaced smoke ask (second)?', 'alertdialog'))) return false;
    const answers = await until(() => window.__answers.length === 2 && window.__answers);
    return (
      opener &&
      JSON.stringify(answers) ===
        JSON.stringify([
          ['first', false],
          ['second', false],
        ]) &&
      Boolean(await settingsFocused())
    );
  });

  await test('a confirm() with focusCancel opens on Cancel, so Enter answers false', async () => {
    const opener = await focusSettings();
    await inPage(() =>
      import('/platform/index.ts').then(({ confirm }) => {
        window.__answers = [];
        confirm({ message: 'Careful smoke ask?', confirmLabel: 'Yes', focusCancel: true }).then(
          (a) => window.__answers.push(a),
        );
      }),
    );
    if (!(await confirmUp())) return false;
    const focused = await inPage(() => document.activeElement?.innerText.trim());
    await key('Enter');
    if (!(await gone('Careful smoke ask?', 'alertdialog'))) return false;
    const answers = await until(() => window.__answers.length === 1 && window.__answers);
    return (
      opener &&
      focused === 'Cancel' &&
      JSON.stringify(answers) === '[false]' &&
      Boolean(await settingsFocused())
    );
  });

  await test('Esc while a shortcut records cancels the recording and leaves Settings open', async () => {
    await inPage(() => document.querySelector('[aria-label=Settings]')?.click());
    const settings = ['[role=dialog]', 'Keybindings'];
    await clickOn('Keybindings', settings);
    const label = await until(() =>
      document.querySelector('[aria-label$=": change shortcut"]')?.getAttribute('aria-label'),
    );
    await clickOn(label, settings);
    const recording = await until(
      (l) => document.querySelector(`[aria-label="${l}"]`)?.innerText.includes('Press keys'),
      label,
    );
    await key('Escape');
    const stopped = await until(
      (l) => !document.querySelector(`[aria-label="${l}"]`)?.innerText.includes('Press keys'),
      label,
    );
    const open = await stays('Keybindings');
    await key('Escape');
    return recording && stopped && open && (await gone('Keybindings'));
  });

  await test("What's new closes on Esc and on Close", async () => {
    if (!(await openWhatsNew())) return false;
    await key('Escape');
    const onEsc = await gone(WHATS_NEW);
    if (!(await openWhatsNew())) return false;
    // The footer's Close (the header's ✕ is "Close" by its title only).
    const point = await until((t) => {
      const b = [...(dialogEl(t)?.querySelectorAll('footer button') ?? [])].find(
        (e) => e.innerText.trim() === 'Close',
      );
      const r = b?.getBoundingClientRect();
      return r && { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    }, WHATS_NEW);
    await clickAt(point);
    return onEsc && (await gone(WHATS_NEW));
  });

  await send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
}
