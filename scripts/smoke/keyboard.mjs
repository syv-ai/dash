// Dash's chords as a person presses them (CDP key events through the page's
// one window listener), which the Node tests cannot send: the close chord
// closes the focused editor group's active tab and never the window; in the
// agent terminal it closes nothing (on Linux, Ctrl+W goes on to the shell).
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
  const close = async () => {
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...CLOSE });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...CLOSE });
  };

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
}
