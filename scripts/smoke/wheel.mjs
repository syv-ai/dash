// A sideways swipe at each surface that switches on the wheel
// (`useWheelTabSwitch`), on the fixture's first task: the task sidebar's
// view under its tabs, the editor's strip and the editor under it, the
// terminal drawer's strip and the terminal under it. (The sidebar's own view
// tabs are tabs.mjs'.) cdp.mjs calls this once the terminal checks are done.

/** In the page: the helpers the checks below run with. */
const PAGE_HELPERS = `
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (ok) => {
    for (let i = 0; i < 40 && !ok(); i++) await wait(100);
    return ok();
  };
  const group = (label) => document.querySelector('[aria-label="' + label + '"]');
  const tabs = (label) => (group(label) ? [...group(label).querySelectorAll('[role=tab]')] : []);
  const selectedTab = (label) => tabs(label).find((t) => t.getAttribute('aria-selected') === 'true');
  const selected = (label) => selectedTab(label)?.innerText.trim().split('\\n')[0] ?? null;
  // One swipe: a step's worth of travel, then quiet past the gesture's end.
  const swipe = async (el, dx) => {
    el.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaX: dx, deltaMode: 0 }));
    await wait(400);
  };
  const press = (el) => {
    const o = { bubbles: true, cancelable: true, composed: true, button: 0, pointerType: 'mouse', isPrimary: true, view: window };
    el.dispatchEvent(new PointerEvent('pointerdown', { ...o, buttons: 1 }));
    el.dispatchEvent(new MouseEvent('mousedown', { ...o, buttons: 1, detail: 1 }));
    el.dispatchEvent(new PointerEvent('pointerup', o));
    el.dispatchEvent(new MouseEvent('mouseup', { ...o, detail: 1 }));
    el.dispatchEvent(new MouseEvent('click', { ...o, detail: 1 }));
  };
  const allFiles = (on) => {
    const s = [...document.querySelectorAll('[role=switch]')].find((el) => el.closest('label')?.textContent.includes('All files'));
    if (s && (s.getAttribute('aria-checked') === 'true') !== on) s.click();
  };
  const row = (path) => document.querySelector('[role=treeitem][data-key$=":f:' + path + '"]');
`;

const inPageWith = (inPage, body) => inPage(`async () => { ${PAGE_HELPERS} ${body} }`);

export async function wheelChecks({ inPage, check, send }) {
  const run = (body) => inPageWith(inPage, body);
  const view = 'Task sidebar view';

  const body = await run(`
    const label = ${JSON.stringify(view)};
    const files = tabs(label).find((t) => t.innerText.trim().startsWith('Files'));
    if (selected(label) !== 'Files') { files?.click(); await wait(800); }
    const item = await until(() => document.querySelector('#changes [role=tree] [role=treeitem]'));
    if (!item) return { item: false };
    const panel = item.closest('[data-wheel-tabs]');
    await swipe(item, 60);
    const next = selected(label);
    await swipe(panel, -60);
    await wait(400);
    return { item: true, next, back: selected(label) };
  `);
  check(
    body.item && body.next === 'History' && body.back === 'Files',
    `wheel: a sideways swipe over the task sidebar's view steps views (${JSON.stringify(body)})`,
  );

  const editor = await run(`
    const label = 'Open files';
    allFiles(true);
    const paths = ['README.md', '.gitignore'];
    if (!(await until(() => paths.every(row)))) return { rows: false };
    row(paths[0]).click();
    if (!(await until(() => tabs(label).length === 1))) return { rows: true, opened: false };
    // Kept open, so the next file opens a tab of its own.
    const first = tabs(label)[0];
    first.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, detail: 2, view: window }));
    await wait(300);
    row(paths[1]).click();
    if (!(await until(() => tabs(label).length === 2 && selected(label) === '.gitignore'))) return { rows: true, opened: false, now: selected(label) };
    await wait(800);
    await swipe(selectedTab(label), -60);
    const strip = selected(label);
    const lines = [...document.querySelectorAll('.monaco-editor:not(.original-in-monaco-diff-editor) .view-lines')].find((el) => el.offsetParent);
    if (lines) await swipe(lines, 60);
    const pane = selected(label);
    for (const t of tabs(label)) {
      press(t.querySelector('[aria-label^="Close"]'));
      await wait(300);
    }
    await until(() => tabs(label).length === 0);
    allFiles(false);
    await wait(400);
    return { rows: true, opened: true, strip, lines: !!lines, pane };
  `);
  check(
    editor.opened && editor.strip === 'README.md',
    `wheel: a sideways swipe over the editor's strip steps its tabs (${JSON.stringify(editor)})`,
  );
  check(
    editor.opened && editor.lines && editor.pane === '.gitignore',
    `wheel: a sideways swipe over the editor steps its tabs (${JSON.stringify(editor)})`,
  );

  const terminal = await run(`
    const label = 'Terminals';
    if (!group(label)) [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Terminal')?.click();
    if (!(await until(() => group(label)))) return { strip: false };
    const ids = () => tabs(label).map((t) => t.dataset.tabId);
    const id = () => selectedTab(label)?.dataset.tabId ?? null;
    let added = null;
    if (ids().length < 2) {
      const n = ids().length;
      press(group(label).parentElement.querySelector('[aria-label="New terminal or wizard"]'));
      await until(() => document.querySelector('[role=menu]'));
      [...document.querySelectorAll('[role=menuitem]')].find((m) => m.textContent.trim() === 'Terminal')?.click();
      await until(() => ids().length > n);
      added = ids().find((t) => t !== ids()[0]) ?? null;
      await wait(500);
    }
    const order = ids();
    const from = order.indexOf(id());
    const dir = from < order.length - 1 ? 1 : -1;
    await swipe(selectedTab(label), 60 * dir);
    const strip = order.indexOf(id()) - from;
    const screen = await until(() => [...document.querySelectorAll('.terminal-drawer .xterm-screen')].find((el) => el.offsetParent));
    if (screen) await swipe(screen, -60 * dir);
    const pane = order.indexOf(id()) - from;
    return { strip: true, count: order.length, dir, stripStep: strip * dir, screen: !!screen, paneStep: pane, added };
  `);
  check(
    terminal.strip && terminal.stripStep === 1,
    `wheel: a sideways swipe over the terminal strip steps its tabs (${JSON.stringify(terminal)})`,
  );
  check(
    terminal.screen && terminal.paneStep === 0,
    `wheel: a sideways swipe over the terminal steps its tabs (${JSON.stringify(terminal)})`,
  );
  // A shell added for the check goes again: Delete on its focused tab.
  if (terminal.added) {
    await run(
      `group('Terminals').querySelector('[role=tab][data-tab-id="${terminal.added}"]')?.focus();`,
    );
    const base = { key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 };
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
    await run('await wait(400);');
  }
}
