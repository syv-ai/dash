// The three rails (the left sidebar's, the task sidebar's, the expanded list
// column's), on the fixture's first task: a toggle crosses to the rail with
// its content held at its open width (`HeldFrame`), a click on the rail (the
// left sidebar has none: ⌘B) opens it at the width it had, and a drag on its
// handle shuts it and opens it again, by DOM pointer events. cdp.mjs calls
// this once the wheel checks are done.

/** In the page: the helpers the checks below run with. */
const PAGE_HELPERS = `
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
  const until = async (ok) => {
    for (let i = 0; i < 40 && !ok(); i++) await wait(100);
    return ok();
  };
  const RAIL_PX = 56;
  const panel = (id) => document.getElementById(id);
  const width = (id) => Math.round(panel(id)?.getBoundingClientRect().width ?? -1);
  const railed = (id) => Math.abs(width(id) - RAIL_PX) <= 1;
  // HeldFrame's body: inside the library's box and the frame's clip.
  const heldWidth = (id) => {
    const style = panel(id)?.firstElementChild?.firstElementChild?.firstElementChild?.getAttribute('style') ?? '';
    const m = /--held-width:\\s*(\\d+)px/.exec(style);
    return m ? Number(m[1]) : null;
  };
  // Every width the content is held at until the panel settles.
  const holdsWhile = async (id, start) => {
    const seen = new Set();
    start();
    for (let t = performance.now(); performance.now() - t < 1800; ) {
      await frame();
      const h = heldWidth(id);
      if (h !== null) seen.add(h);
    }
    return [...seen];
  };
  const o = { bubbles: true, cancelable: true, composed: true, button: 0, pointerType: 'mouse', isPrimary: true, pointerId: 1, view: window };
  // A drag on the panel's handle by dx (px), in steps a frame apart.
  const drag = async (id, dx) => {
    const p = panel(id);
    const sep = p.nextElementSibling?.matches('[data-separator]') ? p.nextElementSibling : p.previousElementSibling;
    const r = sep.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    const at = (cx) => document.elementFromPoint(cx, y) ?? document;
    sep.dispatchEvent(new PointerEvent('pointerdown', { ...o, buttons: 1, clientX: x, clientY: y }));
    for (let i = 1; i <= 12; i++) {
      await wait(16);
      const cx = x + (dx * i) / 12;
      at(cx).dispatchEvent(new PointerEvent('pointermove', { ...o, buttons: 1, clientX: cx, clientY: y }));
    }
    await wait(16);
    at(x + dx).dispatchEvent(new PointerEvent('pointerup', { ...o, buttons: 0, clientX: x + dx, clientY: y }));
    await wait(1500);
  };
  const toggleLeft = () =>
    window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'b', code: 'KeyB', metaKey: true }));
  const clickOn = (selector) => () => document.querySelector(selector)?.click();
`;

/** Each rail: its panel's id, which way its handle opens it, how a toggle
 *  shuts it, and how its rail's click (`by`; the left sidebar's ⌘B) opens it. */
const RAILS = [
  { name: 'left sidebar', id: 'sidebar', out: 1, shut: 'toggleLeft', open: 'toggleLeft', by: '⌘B' },
  {
    name: 'task sidebar',
    id: 'changes',
    out: -1,
    shut: `clickOn('[aria-label="Hide task sidebar"]')`,
    open: `clickOn('#changes [aria-label="Show task sidebar"]')`,
    by: 'a click on the rail',
  },
  {
    name: 'list column',
    id: 'list',
    out: 1,
    shut: `clickOn('[aria-label="Hide files"]')`,
    open: `clickOn('#list [aria-label="Show task sidebar"]')`,
    by: 'a click on the rail',
  },
];

export async function railChecks({ inPage, check }) {
  const run = (body) => inPage(`async () => { ${PAGE_HELPERS} ${body} }`);

  const openFile = async () =>
    check(
      await run(`
        const tab = [...document.querySelectorAll('[role=tab]')].find((t) => /^Files/.test(t.innerText.trim()));
        if (tab?.getAttribute('aria-selected') === 'false') tab.click();
        await until(() => document.querySelector('[role=treeitem][data-key*=":f:"]'));
        document.querySelector('[role=treeitem][data-key*=":f:"]')?.click();
        return await until(() => panel('list') && width('list') > RAIL_PX);
      `),
      'rails: opening a file splits the task sidebar into the list and the editor',
    );

  for (const rail of RAILS) {
    // The list column is there while the editor shows beside it (expanded,
    // which folds the left sidebar): last, the other two checked narrow.
    if (rail.id === 'list' && !(await openFile())) continue;
    const seen = await run(`
      const id = ${JSON.stringify(rail.id)};
      if (!panel(id)) return { panel: false };
      await wait(800);
      const open = width(id);
      const shutHolds = await holdsWhile(id, ${rail.shut});
      const shut = railed(id);
      const openHolds = await holdsWhile(id, ${rail.open});
      const back = width(id);
      await drag(id, ${-rail.out} * (back + 40));
      const dragShut = width(id);
      await drag(id, ${rail.out} * 300);
      const dragOpen = width(id);
      return { panel: true, open, shutHolds, shut, openHolds, back, dragShut, dragOpen };
    `);
    const said = JSON.stringify(seen);
    if (!check(seen.panel, `rails (${rail.name}): its panel is there (${said})`)) continue;
    check(
      seen.shut && seen.shutHolds.some((w) => Math.abs(w - seen.open) <= 1),
      `rails (${rail.name}): toggling crosses the rail with the held frame (${said})`,
    );
    check(
      Math.abs(seen.back - seen.open) <= 2,
      `rails (${rail.name}): ${rail.by} opens the panel at its last width (${said})`,
    );
    check(
      Math.abs(seen.dragShut - 56) <= 1 && seen.dragOpen > 56 + 100,
      `rails (${rail.name}): a drag shuts the panel, and a drag from the rail opens the panel (${said})`,
    );
  }
  // Narrow again, as the walk found it: Esc from inside the editor.
  await run(`
    const ta = document.querySelector('.monaco-editor textarea');
    ta?.focus();
    ta?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape', code: 'Escape' }));
    await until(() => !document.querySelector('.monaco-editor'));
    await wait(1500);
  `);
}
