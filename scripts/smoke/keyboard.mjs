// Dash's chords as a person presses them (CDP key events through the page's
// one window listener), which the Node tests cannot send: the close chord
// closes the focused editor group's active tab and never the window; in the
// agent terminal it closes nothing (on Linux, Ctrl+W goes on to the shell).
// Enter on a file goes into the editor and Escape comes back to its row, the
// next Escape closing the editor. Space on a change shows it without
// leaving the list, and again hides it. The focused pane shows its edge
// line when focus came by key, and not when it came by a press.
// CDP's keys reach the page only, never the native menu, so this checks the
// dispatcher's path; the menu's is checked by hand. cdp.mjs calls this
// narrow on Files, on the fixture's first task, with no editor open.

const META = 4;
const CTRL = 2;
const linux = process.platform === 'linux';

/** The platform's close chord: ⌘W on macOS, Ctrl+W elsewhere. */
const CLOSE = {
  key: 'w',
  code: 'KeyW',
  windowsVirtualKeyCode: 87,
  modifiers: process.platform === 'darwin' ? META : CTRL,
};

export async function keyboardChecks({ inPage, check, send }) {
  const run = (body) =>
    inPage(`async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const until = async (ok) => {
      for (let i = 0; i < 40 && !ok(); i++) await wait(100);
      return ok();
    };
    const allFiles = (on) => {
      const s = [...document.querySelectorAll('[role=switch]')].find((el) => el.closest('label')?.textContent.includes('All files'));
      if (s && (s.getAttribute('aria-checked') === 'true') !== on) s.click();
    };
    const fileRows = () => [...document.querySelectorAll('[data-testid=changes] [role=treeitem][data-key*=":f:"]')];
    const strip = () => document.querySelector('[role=tablist][aria-label="Open files"]');
    const tabs = () => [...(strip()?.querySelectorAll('[role=tab]') ?? [])].map((t) => t.title);
    const editorInput = () => document.querySelector('[data-pane^="editor:"] .monaco-editor textarea');
    const agentInput = () => document.querySelector('[data-pane=agent] .xterm-helper-textarea');
    ${body}
  }`);
  const press = async (k) => {
    // A key that types sends its text with the press, as a keyboard does.
    await send('Input.dispatchKeyEvent', { type: k.text ? 'keyDown' : 'rawKeyDown', ...k });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...k });
  };
  const close = () => press(CLOSE);

  // Two tabs: the first kept open, the second a preview.
  const open = await run(`
    allFiles(true);
    await until(() => fileRows().length >= 2);
    const [a, b] = fileRows();
    if (!b) return { tabs: [] };
    a.click();
    await until(() => tabs().length === 1);
    strip().querySelector('[role=tab]').dispatchEvent(new MouseEvent('dblclick', { bubbles: true, detail: 2 }));
    await wait(200);
    b.click();
    await until(() => tabs().length === 2 && editorInput());
    await wait(500);
    editorInput()?.focus();
    return { tabs: tabs(), focused: document.activeElement === editorInput() };
  `);
  if (
    !check(
      open.tabs.length === 2 && open.focused,
      `keyboard: two editor tabs open, the editor focused (${JSON.stringify(open)})`,
    )
  )
    return;

  await close();
  const closed = await run(`
    await until(() => tabs().length === 1);
    return { tabs: tabs(), visible: document.visibilityState };
  `);
  check(
    closed.tabs.length === 1 && closed.tabs[0] === open.tabs[0] && closed.visible === 'visible',
    `keyboard: the close chord in the editor closes its active tab, and the window stays (${JSON.stringify({ before: open.tabs, ...closed })})`,
  );

  // A listener after Dash's: the chord got past the dispatcher, and xterm sent it on.
  const atAgent = await run(`
    const input = agentInput();
    input?.focus();
    window.__dashSmokeKey = null;
    window.addEventListener('keydown', (e) => { window.__dashSmokeKey = { prevented: e.defaultPrevented }; }, { once: true });
    return { focused: !!input && document.activeElement === input };
  `);
  if (!check(atAgent.focused, 'keyboard: the agent terminal takes focus')) return;
  await close();
  const inAgent = await run(`
    await wait(500);
    const reached = window.__dashSmokeKey;
    delete window.__dashSmokeKey;
    return { tabs: tabs(), agent: !!agentInput(), visible: document.visibilityState, reached };
  `);
  check(
    inAgent.tabs.join() === closed.tabs.join() && inAgent.agent && inAgent.visible === 'visible',
    `keyboard: the close chord in the agent terminal closes nothing (${JSON.stringify(inAgent)})`,
  );
  if (linux)
    check(
      inAgent.reached?.prevented === true,
      `keyboard: Ctrl+W in the agent terminal reaches the terminal, which sends it to the PTY (${JSON.stringify(inAgent.reached)})`,
    );

  // The last tab's close closes the editor, as it was found.
  const last = await run(
    `editorInput()?.focus(); return document.activeElement === editorInput();`,
  );
  await close();
  const none = await run(`
    await until(() => !strip());
    allFiles(false);
    await wait(400);
    return { last: ${last}, editor: !!strip() };
  `);
  check(
    none.last && !none.editor,
    `keyboard: the close chord on the last tab closes the editor (${JSON.stringify(none)})`,
  );

  await enterAndBack({ run, check, press });
  await spaceShows({ run, check, press });
  await paneLine({ run, check, press, send });
}

const ENTER = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 };
const ESCAPE = { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 };

/** Enter on a file row pins it and moves focus into the editor; Escape goes back to the row, then closes the editor. */
async function enterAndBack({ run, check, press }) {
  const row = await run(`
    allFiles(true);
    await until(() => fileRows().length >= 1);
    const row = fileRows()[0];
    row?.focus();
    return { key: row?.dataset.key ?? null, focused: !!row && document.activeElement === row };
  `);
  if (!check(row.focused, `keyboard: a file row takes focus (${JSON.stringify(row)})`)) return;

  await press(ENTER);
  const entered = await run(`
    const inEditor = () => !!document.activeElement?.closest('[data-pane^="editor:"]');
    await until(() => inEditor() && tabs().length === 1);
    return { inEditor: inEditor(), tabs: tabs() };
  `);
  check(
    entered.inEditor && entered.tabs.length === 1 && !entered.tabs[0].endsWith('(preview)'),
    `keyboard: Enter on a file opens it kept, with focus in the editor (${JSON.stringify(entered)})`,
  );

  await press(ESCAPE);
  const back = await run(`
    const onRow = () => document.activeElement?.dataset.key === ${JSON.stringify(row.key)};
    await until(onRow);
    await wait(300);
    return { onRow: onRow(), at: document.activeElement?.dataset.key ?? null, editor: !!strip() };
  `);
  check(
    back.onRow && back.editor,
    `keyboard: Escape in the editor returns to the file's row, the editor still open (${JSON.stringify(back)})`,
  );

  await press(ESCAPE);
  const closed = await run(`
    await until(() => !strip());
    await wait(400);
    const editor = !!strip();
    const body = document.activeElement === document.body;
    allFiles(false);
    return { editor, body };
  `);
  check(
    !closed.editor && !closed.body,
    `keyboard: a second Escape, from the row, closes the editor (${JSON.stringify(closed)})`,
  );
}

const SPACE = { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' };

/** Space on a change previews it with focus kept on its row; Space again hides the preview. */
async function spaceShows({ run, check, press }) {
  const row = await run(`
    allFiles(false);
    await until(() => fileRows().length >= 1);
    const row = fileRows()[0];
    row?.focus();
    return { key: row?.dataset.key ?? null, focused: !!row && document.activeElement === row };
  `);
  if (!check(row.focused, `keyboard: a change's row takes focus (${JSON.stringify(row)})`)) return;
  const onRow = `document.activeElement?.dataset.key === ${JSON.stringify(row.key)}`;

  await press(SPACE);
  const shown = await run(`
    await until(() => tabs().length === 1);
    await wait(400);
    return { tabs: tabs(), onRow: ${onRow} };
  `);
  check(
    shown.tabs.length === 1 && shown.tabs[0].endsWith('(preview)') && shown.onRow,
    `keyboard: Space on a change shows it as a preview, focus kept on its row (${JSON.stringify(shown)})`,
  );

  await press(SPACE);
  const hidden = await run(`
    await until(() => !strip());
    await wait(400);
    return { editor: !!strip(), onRow: ${onRow} };
  `);
  check(
    !hidden.editor && hidden.onRow,
    `keyboard: Space again on the change its preview shows hides it, focus kept (${JSON.stringify(hidden)})`,
  );
}

/** ⌘` (Ctrl+Shift+` elsewhere): the agent terminal, by key. */
const TERMINAL = {
  key: '`',
  code: 'Backquote',
  windowsVirtualKeyCode: 192,
  modifiers: process.platform === 'darwin' ? META : CTRL | 8,
};

/** The edge line follows how focus came: a press on a list row shows none, ⌘` to the terminal shows it there only. */
async function paneLine({ run, check, press, send }) {
  const lines = `
    const lines = () => [...document.querySelectorAll('[data-pane-focus]')].map((el) => el.dataset.pane);
  `;
  const folder = await run(`
    const row = document.querySelector('[data-testid=changes] [role=treeitem][data-key*=":d:"]');
    const r = row?.getBoundingClientRect();
    return r ? { key: row.dataset.key, x: r.left + 24, y: r.top + r.height / 2 } : null;
  `);
  if (!check(folder, 'keyboard: Changes lists a folder to press')) return;
  const tap = async () => {
    const at = { x: folder.x, y: folder.y, button: 'left', clickCount: 1 };
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', buttons: 1, ...at });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', buttons: 0, ...at });
  };

  await tap();
  const pressed = await run(`${lines}
    await wait(300);
    return { at: document.activeElement?.closest('[data-pane]')?.dataset.pane ?? null, lines: lines() };
  `);
  check(
    pressed.at === 'list' && pressed.lines.length === 0,
    `keyboard: a press in the list shows no pane line (${JSON.stringify(pressed)})`,
  );

  await press(TERMINAL);
  const keyed = await run(`${lines}
    await until(() => lines().includes('agent'));
    return { lines: lines(), at: document.activeElement?.closest('[data-pane]')?.dataset.pane ?? null };
  `);
  check(
    keyed.at === 'agent' && keyed.lines.join() === 'agent',
    `keyboard: ⌘\` to the terminal shows its pane line, and only its (${JSON.stringify(keyed)})`,
  );

  // The folder pressed back as it was.
  await tap();
  await run(`await wait(300);`);
}
