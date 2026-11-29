// The PR list behind a PrBadge (UI plan U6c), in the gallery's "Badge ·
// StatusDot" section: `PR #398` (open, checks failing, with a task, so Fix
// CI) lists PRs #412, #398 and #377 as a DropdownMenu. What it pins is the
// browser's and Radix's (roving focus, Esc, focus return, computed colour),
// so it runs over CDP; keys go through CDP's Input domain as trusted events.

const KEYS = {
  Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' },
  Escape: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 },
};
const TRIGGER = 'PR #398';

/** The PR menu's state: open or not, its rows, its label, where the focus is. */
function prMenu(trigger) {
  const t = [...document.querySelectorAll('button')].find((b) => b.innerText.trim() === trigger);
  const menu = t && document.getElementById(t.getAttribute('aria-controls'));
  const focus = document.activeElement;
  return {
    triggerFocused: focus === t,
    open: Boolean(menu),
    role: menu?.getAttribute('role') ?? null,
    label: menu ? [...menu.children].some((c) => c.innerText === 'PRs from this branch') : false,
    items: [...(menu?.querySelectorAll('[role=menuitem]') ?? [])].map((i) => ({
      text: i.innerText.replace(/\s+/g, ' ').trim(),
      focused: i === focus,
      icon: i.querySelector("svg") && getComputedStyle(i.querySelector("svg")).color,
    })),
    fixCi: Boolean(menu?.querySelector('[aria-label^="Fix CI"]')),
  };
}

/**
 * @param {object} t the smoke run's helpers
 * @param {(method: string, params?: object) => Promise<any>} t.send CDP
 * @param {(fn: Function, ...args: any[]) => Promise<any>} t.inPage
 * @param {(ok: unknown, what: string) => boolean} t.check
 */
export async function galleryPrMenuChecks({ send, inPage, check }) {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  async function key(name) {
    const { text, ...k } = KEYS[name];
    await send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', text, ...k });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...k });
    // The menu's open, its focus move and its exit settle in a frame or two.
    await sleep(250);
  }
  const state = () => inPage(prMenu, TRIGGER);
  const said = (v) => JSON.stringify(v);

  const focused = await inPage((name) => {
    const t = [...document.querySelectorAll('button')].find((b) => b.innerText.trim() === name);
    t?.scrollIntoView({ block: 'center' });
    t?.focus();
    return document.activeElement === t;
  }, TRIGGER);
  if (!check(focused, `pr menu: the gallery shows "${TRIGGER}"`)) return;

  await key('Enter');
  const opened = await state();
  check(
    opened.role === 'menu' &&
      opened.label &&
      opened.items.length === 3 &&
      opened.items[0].text.startsWith('#412') &&
      opened.items[0].focused,
    `pr menu: Enter opens a menu under its label, the first PR focused (${said(opened)})`,
  );
  check(
    new Set(opened.items.map((i) => i.icon)).size > 1,
    `pr menu: each PR's icon keeps its state's colour (${said(opened.items.map((i) => i.icon))})`,
  );
  check(opened.fixCi, `pr menu: the failing PR's row has its Fix CI (${said(opened)})`);

  await key('ArrowDown');
  const second = await state();
  await key('ArrowDown');
  const third = await state();
  check(
    second.items[1]?.focused && third.items[2]?.focused,
    `pr menu: ArrowDown walks the PRs (${said([second.items, third.items])})`,
  );

  await key('Escape');
  const closed = await state();
  check(
    !closed.open && closed.triggerFocused,
    `pr menu: Esc closes it and gives the focus back to the badge (${said(closed)})`,
  );
}
