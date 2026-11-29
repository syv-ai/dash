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
  const mouse = (type, { x, y }) =>
    send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: 1, clickCount: 1 });
  async function clickAt(point) {
    await mouse('mousePressed', point);
    await mouse('mouseReleased', point);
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
          ...(root?.querySelectorAll('button, [role=switch], input, textarea') ?? []),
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
  async function clickOn(label, scope) {
    const point = await centreOf(label, scope);
    if (!point) throw new Error(`no "${label}" to click`);
    await clickAt(point);
  }

  // ── Page state ──
  /** The dialog (or alertdialog) whose text holds `title`; never one only the gallery pins. */
  const dialogWith = (title, role = 'dialog') =>
    inPage(
      (t, r) => [...document.querySelectorAll(`[role=${r}]`)].some((d) => d.innerText.includes(t)),
      title,
      role,
    );
  const gone = (title, role) =>
    until(
      (t, r) => ![...document.querySelectorAll(`[role=${r}]`)].some((d) => d.innerText.includes(t)),
      title,
      role ?? 'dialog',
    );
  const log = () => inPage(() => document.querySelector('[data-gallery-log]')?.innerText ?? '');
  const logged = (what) =>
    until((w) => document.querySelector('[data-gallery-log]')?.innerText.includes(w), what);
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
    return until(
      (t) => [...document.querySelectorAll('[role=dialog]')].some((d) => d.innerText.includes(t)),
      TITLE,
    );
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
    if (
      !(await until(() =>
        [...document.querySelectorAll('[role=dialog]')].some((d) =>
          d.innerText.includes('Nested dialog'),
        ),
      ))
    )
      return false;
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
      const d = [...document.querySelectorAll('[role=dialog]')].find((e) =>
        e.innerText.includes(t),
      );
      const h = d.querySelector('h2').getBoundingClientRect();
      return { x: h.x + h.width / 2, y: h.y + h.height / 2 };
    }, TITLE);
    await drag(card, BACKDROP);
    return stays(TITLE);
  });

  await test('opening moves focus into the dialog; closing returns it to the opener', async () => {
    if (!(await openFixture())) return false;
    const inside = await until(
      (t) =>
        [...document.querySelectorAll('[role=dialog]')]
          .find((d) => d.innerText.includes(t))
          ?.contains(document.activeElement),
      TITLE,
    );
    await key('Escape');
    if (!(await gone(TITLE))) return false;
    return inside && until(() => document.activeElement?.innerText?.trim() === 'Open dialog');
  });

  await test('useModalClose runs the exit before onClose', async () => {
    if (!(await openFixture())) return false;
    await clickOn('Done', SCOPE);
    const exiting = await inPage((t) => {
      const d = [...document.querySelectorAll('[role=dialog]')].find((e) =>
        e.innerText.includes(t),
      );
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
        150,
        (t) =>
          ![...document.querySelectorAll('[role=dialog]')].some((d) => d.innerText.includes(t)) &&
          document.querySelector('[data-gallery-log]').innerText.includes('closed'),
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
    const focused = await until(() => {
      const confirm = [...document.querySelectorAll('[role=alertdialog]')].find((d) =>
        d.innerText.includes('Discard changes?'),
      );
      return (
        confirm?.contains(document.activeElement) && document.activeElement.innerText === 'Discard'
      );
    });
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
    return until(
      (t) => [...document.querySelectorAll('[role=dialog]')].some((d) => d.innerText.includes(t)),
      WHATS_NEW,
    );
  };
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
      const d = [...document.querySelectorAll('[role=dialog]')].find((e) =>
        e.innerText.includes(t),
      );
      const b = [...(d?.querySelectorAll('footer button') ?? [])].find(
        (e) => e.innerText.trim() === 'Close',
      );
      const r = b?.getBoundingClientRect();
      return r && { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    }, WHATS_NEW);
    await clickAt(point);
    return onEsc && (await gone(WHATS_NEW));
  });
}
