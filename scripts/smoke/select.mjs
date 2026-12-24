// The Select primitive's interactive behaviour, which the Node tests cannot
// reach (no DOM there): cdp.mjs calls these with its page helpers. The gallery
// holds a "Model" select (Opus, Sonnet, Haiku) and a "Permission mode" one
// whose Yolo is off with a reason; Settings holds "Terminal font".
//
// Keys go to the focused element as DOM events, as a real key would reach it.
// The list is the element the trigger's aria-controls names, its rows Radix's
// collection items.

/** In the page: the helpers the checks below run with, by trigger label. */
const PAGE_HELPERS = `
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const trigger = (label) => document.querySelector('[aria-label="' + label + '"]');
  const list = (label) => {
    const id = trigger(label)?.getAttribute('aria-controls');
    return id ? document.getElementById(id) : null;
  };
  const rows = (label) => [...(list(label)?.querySelectorAll('[data-radix-collection-item]') ?? [])];
  const text = (el) => el?.innerText.trim() ?? null;
  const highlighted = (label) => text(rows(label).find((r) => r.hasAttribute('data-highlighted')));
  const key = (k) =>
    document.activeElement.dispatchEvent(
      new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }),
    );
  const openByKey = async (label) => {
    trigger(label).focus();
    key('Enter');
    await wait(300);
    // It scales in: measured on the way, it is smaller than it opens to.
    await Promise.all((list(label)?.getAnimations() ?? []).map((a) => a.finished));
  };
  const closeAll = async (label) => {
    for (let i = 0; i < 3 && list(label); i++) {
      key('Escape');
      await wait(400);
    }
  };
`;

/** Run `body` (an async function's body, with the helpers in scope) in the page. */
const inPageWith = (inPage, body) => inPage(`async () => { ${PAGE_HELPERS} ${body} }`);

/** In the gallery: keys, the check, the pointer, a disabled option and its ⓘ. */
export async function gallerySelectChecks({ inPage, check }) {
  const run = (body) => inPageWith(inPage, body);

  const keys = await run(`
    const label = 'Model';
    await openByKey(label);
    const opened = { open: !!list(label), at: highlighted(label) };
    key('ArrowDown');
    await wait(200);
    const moved = highlighted(label);
    key('Enter');
    await wait(400);
    const picked = { closed: !list(label), shows: text(trigger(label)), focus: document.activeElement === trigger(label) };
    await openByKey(label);
    const reopened = highlighted(label);
    key('ArrowDown');
    await wait(200);
    key('Escape');
    await wait(400);
    const escaped = { closed: !list(label), shows: text(trigger(label)) };
    return { opened, moved, picked, reopened, escaped };
  `);
  check(
    keys.opened.open && keys.opened.at === 'Opus',
    `select: Enter opens the list (${JSON.stringify(keys.opened)})`,
  );
  check(keys.moved === 'Sonnet', `select: ArrowDown moves to the next row (${keys.moved})`);
  check(
    keys.picked.closed && keys.picked.shows === 'Sonnet' && keys.picked.focus,
    `select: Enter picks it, closes and gives focus back (${JSON.stringify(keys.picked)})`,
  );
  check(
    keys.reopened === 'Sonnet',
    `select: opening by key starts on the selected row, Sonnet, not the first (${keys.reopened})`,
  );
  check(
    keys.escaped.closed && keys.escaped.shows === 'Sonnet',
    `select: Esc closes the list without a change (${JSON.stringify(keys.escaped)})`,
  );

  const look = await run(`
    const label = 'Model';
    await openByKey(label);
    const marked = rows(label).map((r) => [text(r), r.dataset.state, !!r.querySelector('svg.lucide-check')]);
    const t = trigger(label).getBoundingClientRect();
    const l = list(label).getBoundingClientRect();
    key('h');
    await wait(300);
    const typed = highlighted(label);
    await closeAll(label);
    return { marked, t: [t.left, t.bottom, t.width], l: [l.left, l.top, l.width], typed };
  `);
  const checked = look.marked.filter(([, state, mark]) => state === 'checked' || mark);
  check(
    checked.length === 1 &&
      checked[0][0] === 'Sonnet' &&
      checked[0][1] === 'checked' &&
      checked[0][2],
    `select: only the selected row is checked and shows the tick (${JSON.stringify(look.marked)})`,
  );
  const [tLeft, tBottom, tWidth] = look.t;
  const [lLeft, lTop, lWidth] = look.l;
  check(
    Math.abs(lLeft - tLeft) <= 1 && lWidth >= tWidth - 1 && lTop >= tBottom && lTop <= tBottom + 8,
    `select: the list opens below the trigger, at its left and at least its width (trigger ${look.t}, list ${look.l})`,
  );
  check(
    look.typed === 'Haiku',
    `select: typing a letter in the open list moves to its row (${look.typed})`,
  );

  const pointer = await run(`
    const label = 'Model';
    const press = (el, type) =>
      el?.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse' }));
    press(trigger(label), 'pointerdown');
    await wait(300);
    const open = !!list(label);
    // The opening press's release, once the list is up: Radix swallows it.
    press(trigger(label), 'pointerup');
    const row = rows(label).find((r) => text(r) === 'Opus');
    press(row, 'pointerdown');
    press(row, 'pointerup');
    await wait(400);
    return { open, closed: !list(label), shows: text(trigger(label)) };
  `);
  check(
    pointer.open && pointer.closed && pointer.shows === 'Opus',
    `select: a press opens it and a press on a row picks it (${JSON.stringify(pointer)})`,
  );

  const typed = await run(`
    const label = 'Model';
    trigger(label).focus();
    key('h');
    await wait(300);
    return { open: !!list(label), shows: text(trigger(label)) };
  `);
  check(
    !typed.open && typed.shows === 'Opus',
    `select: typing a letter on the closed trigger does nothing (${JSON.stringify(typed)})`,
  );

  const off = await run(`
    const label = 'Permission mode';
    await openByKey(label);
    const visited = [highlighted(label)];
    for (let i = 0; i < 3; i++) {
      key('ArrowDown');
      await wait(200);
      visited.push(highlighted(label));
    }
    const yolo = rows(label).find((r) => text(r) === 'Yolo');
    yolo.click();
    await wait(300);
    const clicked = { open: !!list(label), shows: text(trigger(label)) };
    const info = yolo.querySelector('[aria-label="Why it is off"]');
    const box = info.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    const takesPointer = !!hit && info.contains(hit);
    // The ⓘ's own tooltip: the one its aria-describedby names while open.
    const tip = () => document.getElementById(info.getAttribute('aria-describedby'))?.textContent ?? '';
    const at = { clientX: box.left + 2, clientY: box.top + 2, pointerType: 'mouse' };
    info.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, ...at }));
    await wait(700);
    const onHover = tip();
    // Leaving, then moving off Radix's grace area between the ⓘ and its
    // tooltip, once that area is listening.
    info.dispatchEvent(new PointerEvent('pointerleave', { ...at, clientX: box.left - 1 }));
    await wait(100);
    document.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'mouse', clientX: 0, clientY: 0 }));
    await wait(700);
    const afterLeave = tip();
    info.focus();
    await wait(700);
    const onFocus = tip();
    await closeAll(label);
    return { visited, clicked, takesPointer, onHover, afterLeave, onFocus, closed: !list(label) };
  `);
  const reason = 'Claude Code turns it off in this folder.';
  check(
    !off.visited.includes('Yolo'),
    `select: the arrow keys pass over a disabled option (${off.visited})`,
  );
  check(
    off.clicked.open && off.clicked.shows === 'Ask',
    `select: a click on a disabled option picks nothing (${JSON.stringify(off.clicked)})`,
  );
  check(off.takesPointer, "select: a disabled option's ⓘ takes the pointer");
  check(
    off.onHover.includes(reason) && !off.afterLeave.includes(reason),
    `select: the ⓘ shows the reason on hover (hover "${off.onHover}", after "${off.afterLeave}")`,
  );
  check(off.onFocus.includes(reason), `select: the ⓘ shows the reason on focus ("${off.onFocus}")`);
  check(off.closed, 'select: Esc closes the list with the tooltip');
}

/** In the open Settings dialog: Esc closes the select's list and leaves the dialog open. */
export async function dialogSelectChecks({ inPage, check }) {
  const esc = await inPageWith(
    inPage,
    `
    const label = 'Terminal font';
    await openByKey(label);
    const open = !!list(label);
    key('Escape');
    await wait(500);
    return {
      open,
      closed: !list(label),
      dialog: !!document.querySelector('[role=dialog]'),
      focus: document.activeElement === trigger(label),
    };
  `,
  );
  check(
    esc.open && esc.closed && esc.dialog && esc.focus,
    `select: Esc in a select inside a dialog closes the list and leaves the dialog open (${JSON.stringify(esc)})`,
  );
}
