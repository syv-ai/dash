// The PR list behind a PrBadge, in the gallery's "Badge ·
// StatusDot" section: `PR #398` (open, checks failing, with a task) lists PRs
// #412, #398 and #377 as cards in a popover, a "Fix CI" label on #398's;
// `PR #451` (linked to the task, the branch's #377 merged) lists them in two
// labelled groups; `PR #540` lists forty, which scroll. Under them, the task details' PR rows
// (`data-gallery-pr-rows`, and `data-gallery-linked-pr-rows` with Unlink). What it pins
// is the browser's, Radix's and the list keys' (`useRovingList`'s arrows and
// type-ahead, the modal popover's Tab trap, Esc and focus return, a press's
// scale, computed colour), so it runs over CDP; keys and the outside click go
// through CDP's Input domain as trusted events.

import { sleep } from '../instance/process.mjs';

const KEYS = {
  Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' },
  Escape: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 },
  End: { key: 'End', code: 'End', windowsVirtualKeyCode: 35 },
  Tab: { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 },
  ShiftTab: { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: 8 },
  Hash: { key: '#', code: 'Digit3', windowsVirtualKeyCode: 51, text: '#', modifiers: 8 },
  Three: { key: '3', code: 'Digit3', windowsVirtualKeyCode: 51, text: '3' },
};
const TRIGGER = 'PR #398';
const LINKED_TRIGGER = 'PR #451';
const LONG_TRIGGER = 'PR #540';
/** The tallest a popover's list gets (`--popover-max-h`). */
const LIST_MAX = { share: 0.6, px: 520 };

/** The PR list's state: open or not, its group labels, its cards (each its text, whether
 *  it has the focus, its icon's colour, its Fix CI label's name), where the focus is. */
function prMenu(trigger) {
  const t = [...document.querySelectorAll('button')].find((b) => b.innerText.trim() === trigger);
  const list = t && document.getElementById(t.getAttribute('aria-controls'));
  const focus = document.activeElement;
  return {
    triggerFocused: focus === t,
    open: Boolean(list),
    role: list?.getAttribute('role') ?? null,
    name: list?.getAttribute('aria-label') ?? null,
    focusInside: Boolean(list?.contains(focus)),
    labels: [...(list?.querySelectorAll('[role=group] > h3') ?? [])].map((l) => l.innerText.trim()),
    // A card's label is the list's row: the button with its key.
    items: [...(list?.querySelectorAll('button[data-key]') ?? [])].map((card) => {
      const svg = card.querySelector('svg');
      const fixCi = card.parentElement.querySelector('button[aria-label^="Fix CI"]');
      return {
        text: card.innerText.replace(/\s+/g, ' ').trim(),
        focused: card === focus,
        icon: svg && getComputedStyle(svg).color,
        fixCi: fixCi && { name: fixCi.getAttribute('aria-label'), text: fixCi.innerText.trim() },
      };
    }),
    focusName: focus?.getAttribute('aria-label') ?? focus?.innerText.trim().split(/\s+/)[0],
  };
}

/** The `scale` of the first row `selector` names, at rest and with it and its
 *  label button held down (`:active`, forced). */
async function pressScale(send, selector) {
  const { root } = await send('DOM.getDocument');
  const { nodeId: label } = await send('DOM.querySelector', { nodeId: root.nodeId, selector });
  // The row is the label's nearest ancestor with the row's state attribute.
  const { result } = await send('Runtime.evaluate', {
    expression: `document.querySelector(${JSON.stringify(selector)}).closest('[data-selected]')`,
  });
  const { nodeId: row } = await send('DOM.requestNode', { objectId: result.objectId });
  const scaleOf = async () => {
    const { computedStyle } = await send('CSS.getComputedStyleForNode', { nodeId: row });
    return computedStyle.find((p) => p.name === 'scale')?.value;
  };
  await send('CSS.enable');
  const at = await scaleOf();
  for (const nodeId of [row, label])
    await send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['active'] });
  // The scale's transition, `duration-quick`, ends before it is read.
  await sleep(300);
  const pressed = await scaleOf();
  for (const nodeId of [row, label])
    await send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] });
  return { at, pressed };
}

/** The task details' PR rows: each row's label button, its other buttons, its ink. */
function prRows() {
  const rows = document.querySelector('[data-gallery-pr-rows]');
  if (!rows) return null;
  return [...rows.children].map((row) => {
    const [label, ...rest] = row.querySelectorAll('button');
    return {
      label: label?.innerText.replace(/\s+/g, ' ').trim(),
      iconInLabel: Boolean(label?.querySelector('svg')),
      others: rest.map((b) => b.getAttribute('aria-label') ?? b.innerText.trim()),
      ink: getComputedStyle(row).color,
    };
  });
}

/**
 * @param {object} t the smoke run's helpers
 * @param {(method: string, params?: object) => Promise<any>} t.send CDP
 * @param {(fn: Function, ...args: any[]) => Promise<any>} t.inPage
 * @param {(ok: unknown, what: string) => boolean} t.check
 */
export async function galleryPrMenuChecks({ send, inPage, check }) {
  async function key(name) {
    const { text, ...k } = KEYS[name];
    await send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', text, ...k });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...k });
    // The menu's open, its focus move and its exit settle in a frame or two.
    await sleep(250);
  }
  const state = () => inPage(prMenu, TRIGGER);
  const said = (v) => JSON.stringify(v);
  const focusedText = (s) => s.items.find((i) => i.focused)?.text;

  const focused = await inPage((name) => {
    const t = [...document.querySelectorAll('button')].find((b) => b.innerText.trim() === name);
    t?.scrollIntoView({ block: 'center' });
    t?.focus();
    return document.activeElement === t;
  }, TRIGGER);
  if (!check(focused, `pr list: the gallery shows "${TRIGGER}"`)) return;

  await key('Enter');
  const opened = await state();
  check(
    opened.role === 'dialog' &&
      opened.name === 'Pull requests' &&
      said(opened.labels) === said(['PRs from this branch']) &&
      said(opened.items.map((i) => i.text.split(' ')[0])) === said(['#412', '#398', '#377']) &&
      opened.items[0].focused,
    `pr list: Enter opens its cards under their label, the first focused (${said(opened)})`,
  );
  check(
    new Set(opened.items.map((i) => i.icon)).size === 3,
    `pr list: each PR's icon keeps its state's colour (${said(opened.items.map((i) => i.icon))})`,
  );
  check(
    said(opened.items.map((i) => i.fixCi)) ===
      said([null, { name: 'Fix CI for #398', text: 'Fix CI' }, null]),
    `pr list: only the failing PR's card has a "Fix CI" label (${said(opened.items.map((i) => i.fixCi))})`,
  );
  check(
    said(opened.items.map((i) => i.text.split(' ').slice(-2).join(' '))) ===
      said(['checks passing', 'checks failing', 'Theme merged']),
    `pr list: each card says its state in words (${said(opened.items.map((i) => i.text))})`,
  );

  await key('ArrowDown');
  const second = focusedText(await state());
  await key('ArrowDown');
  const third = focusedText(await state());
  check(
    second?.startsWith('#398') && third?.startsWith('#377'),
    `pr list: ArrowDown walks the cards (${said([second, third])})`,
  );
  // Typing finds a card by what it reads, its number first.
  await key('Hash');
  await key('Three');
  const typed = focusedText(await state());
  check(typed?.startsWith('#398'), `pr list: typing "#3" goes to #398's card (${said(typed)})`);
  // A press scales the card as a task card's does (its label is the row's own button).
  const pressed = await pressScale(send, '[data-radix-popper-content-wrapper] button[data-key]');
  check(
    pressed.at === 'none' && pressed.pressed !== 'none',
    `pr list: a press on a card scales it (${said(pressed)})`,
  );
  await key('ArrowDown');
  // Modal, as the menu was: Tab past the last control comes round to the first
  // inside, never out of the list (where it would close and drop the focus).
  await key('Tab');
  const wrapped = await state();
  check(
    wrapped.open && wrapped.focusInside && wrapped.focusName === 'Fix CI for #398',
    `pr list: Tab from the last card stays in the list, on the first control (${said(wrapped)})`,
  );
  // And Shift+Tab from that first control comes round to the last card. (Esc on
  // Fix CI would first close its tooltip, the top layer, as anywhere.)
  await key('ShiftTab');
  const round = await state();
  check(
    round.open && round.focusInside && focusedText(round)?.startsWith('#377'),
    `pr list: Shift+Tab from the first control stays in the list, on the last card (${said(round)})`,
  );
  await key('Escape');
  const closed = await state();
  check(
    !closed.open && closed.triggerFocused,
    `pr list: Esc closes it and gives the focus back to the badge (${said(closed)})`,
  );

  // Shift+Tab from the first card comes round to the last control, #398's Fix
  // CI, which acts and closes the list (the gallery's task is none, so it
  // types nothing).
  await key('Enter');
  await key('ShiftTab');
  const back = await state();
  await key('Enter');
  const fixed = await state();
  check(
    back.open && back.focusInside && back.focusName === 'Fix CI for #398',
    `pr list: Shift+Tab from the first card stays in the list (${said(back)})`,
  );
  check(
    !fixed.open && fixed.triggerFocused,
    `pr list: Fix CI closes the list, the focus back on the badge (${said(fixed)})`,
  );

  // A click outside closes it too, the focus back on the badge.
  await key('Enter');
  for (const type of ['mousePressed', 'mouseReleased'])
    await send('Input.dispatchMouseEvent', { type, x: 4, y: 4, button: 'left', clickCount: 1 });
  await sleep(250);
  const outside = await state();
  check(
    !outside.open && outside.triggerFocused,
    `pr list: a click outside closes it, the focus back on the badge (${said(outside)})`,
  );

  // The task details' rows: the label button holds the icon, number and title;
  // Fix CI is a Tab stop of its own on the failing PR; a past PR is dimmed.
  const rows = await inPage(prRows);
  check(
    rows?.length === 3 &&
      rows.every((r) => r.iconInLabel) &&
      JSON.stringify(rows.map((r) => r.label)) ===
        JSON.stringify(['#412 Primitives', '#398 Shell', '#377 Theme']) &&
      JSON.stringify(rows.map((r) => r.others.length)) === JSON.stringify([0, 1, 0]),
    `pr rows: the icon, number and title are one button, Fix CI trails the failing PR (${said(rows)})`,
  );
  check(
    rows && rows[0].ink !== rows[2].ink && rows[0].ink === rows[1].ink,
    `pr rows: a past PR's row is dimmed (${said(rows?.map((r) => r.ink))})`,
  );
  const tabbed = await inPage(() => {
    const row = document.querySelector('[data-gallery-pr-rows]').children[1];
    row.querySelector('button').focus();
    return true;
  });
  await key('Tab');
  const onFixCi = await inPage(() =>
    document.activeElement?.getAttribute('aria-label')?.startsWith('Fix CI'),
  );
  check(tabbed && onFixCi, 'pr rows: Tab from the failing PR reaches its Fix CI');

  // Fix CI deletes and discards nothing, so it isn't red (red is for deleting or discarding): hovered (the
  // only state a red icon button shows it in), its ink is not the failing
  // label's beside it.
  await send('DOM.getDocument');
  const { result: handle } = await send('Runtime.evaluate', {
    expression: 'document.activeElement',
  });
  const { nodeId } = await send('DOM.requestNode', { objectId: handle.objectId });
  // No colour transition, so the hover ink reads at once, not partway.
  await inPage(() => document.activeElement.style.setProperty('transition', 'none'));
  await send('CSS.enable');
  await send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['hover'] });
  const fixCi = await inPage(() => {
    const button = document.activeElement;
    const row = button.closest('[data-gallery-pr-rows] > *');
    // The innermost span saying it: the state label.
    const label = [...row.querySelectorAll('span')]
      .filter((s) => /failing/.test(s.innerText))
      .at(-1);
    return {
      ink: getComputedStyle(button).color,
      failing: label && getComputedStyle(label).color,
    };
  });
  await send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] });
  await inPage(() => document.activeElement.style.removeProperty('transition'));
  check(
    fixCi.failing && fixCi.ink !== fixCi.failing,
    `pr rows: Fix CI is a neutral button, not red on hover (${said(fixCi)})`,
  );

  // A PR linked to the task, not from its branch: the badge shows it as current
  // and its menu lists it apart from the branch's own; its row unlinks.
  const linkedFocused = await inPage((name) => {
    const t = [...document.querySelectorAll('button')].find((b) => b.innerText.trim() === name);
    t?.scrollIntoView({ block: 'center' });
    t?.focus();
    return document.activeElement === t;
  }, LINKED_TRIGGER);
  if (!check(linkedFocused, `pr list: the gallery shows "${LINKED_TRIGGER}"`)) return;
  await key('Enter');
  const linked = await inPage(prMenu, LINKED_TRIGGER);
  check(
    linked.open &&
      said(linked.labels) === said(['PRs from this branch', 'PRs linked to this task']) &&
      said(linked.items.map((i) => i.text.split(' ')[0])) === said(['#377', '#451']),
    `pr list: a linked PR is listed under its own label, after the branch's (${said(linked)})`,
  );
  await key('Escape');
  const linkedRows = await inPage(() =>
    [
      ...(document.querySelector('[data-gallery-linked-pr-rows]')?.querySelectorAll('button') ??
        []),
    ].map((b) => b.getAttribute('aria-label') ?? b.innerText.trim()),
  );
  check(
    linkedRows.length === 2 && linkedRows[1] === 'Unlink #451 from this task',
    `pr rows: a linked PR's row trails an Unlink button (${said(linkedRows)})`,
  );

  // Forty PRs: the list stays within its cap, and the keys scroll it.
  await inPage((name) => {
    const t = [...document.querySelectorAll('button')].find((b) => b.innerText.trim() === name);
    t?.scrollIntoView({ block: 'center' });
    t?.focus();
  }, LONG_TRIGGER);
  await key('Enter');
  await key('End');
  const long = await inPage(async (name) => {
    const t = [...document.querySelectorAll('button')].find((b) => b.innerText.trim() === name);
    const list = t && document.getElementById(t.getAttribute('aria-controls'));
    if (!list) return null;
    // It scales in: measured on the way, it is smaller than it opens to.
    await Promise.all(list.getAnimations().map((a) => a.finished));
    const box = list.getBoundingClientRect();
    const card = document.activeElement.getBoundingClientRect();
    return {
      height: box.height,
      bottom: box.bottom,
      window: innerHeight,
      focused: document.activeElement.innerText.trim().split(/\s+/)[0],
      inView: card.top >= box.top && card.bottom <= box.bottom,
    };
  }, LONG_TRIGGER);
  check(
    long &&
      long.height <= Math.min(long.window * LIST_MAX.share, LIST_MAX.px) + 1 &&
      long.bottom <= long.window,
    `pr list: forty PRs stay within its cap and the window (${said(long)})`,
  );
  check(
    long?.inView && long.focused === '#501',
    `pr list: End scrolls to the last card (${said(long)})`,
  );
  await key('Escape');
}
