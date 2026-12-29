// Dash's chords as a person presses them (CDP key events through the page's
// one window listener), which the Node tests cannot send: the close chord
// closes the focused editor group's active tab and never the window; in the
// agent terminal it closes nothing (on Linux, Ctrl+W goes on to the shell).
// Enter on a file goes into the editor and Escape comes back to its row, the
// next Escape closing the editor; with suggest, find or a hover open in the
// editor, Escape closes that first and focus stays. Space on a change shows it without
// leaving the list, and again hides it. History takes the same keys (↓ → ↓
// Enter reaches a commit's file in the editor), and typing in the app
// sidebar jumps to a task by its name. Focus on an element leaving the page
// heals back into its pane. The focused pane shows its edge
// line when focus came by key, and not when it came by a press. The terminal
// chord goes to the agent and back to the row it left; the walk visits every
// shown pane and the direction commands land in a pane or leave focus be.
// Go to… (⌘E) and a letter show History and Files from the terminal with
// focus on the list's row, and from there Space, Enter and Escape go as on
// any row; Escape in the box, or its chord again, gives focus back. The
// next-tab chord steps the editor's tabs, and a closed tab reopens. Ctrl+Tab
// held lists the tasks and switches only on Ctrl's release (switcherChecks).
// CDP's keys reach the page only, never the native menu, so this checks the
// dispatcher's path; the menu's is checked by hand. cdp.mjs calls this
// narrow on Files, on the fixture's first task, with no editor open.

import { appShown, EDITOR_INPUT, listedTasks } from './nav.mjs';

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

export async function keyboardChecks(ctx) {
  const { inPage, check, send } = ctx;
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
    const tabs = () => [...(strip()?.querySelectorAll('[role=tab]') ?? [])].map((t) => t.getAttribute('aria-description'));
    const editorInput = () => document.querySelector('[data-pane^="editor:"] ${EDITOR_INPUT}');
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

  const sidebarBack = await openWhileClosing({ run, check, press });
  await goneUnderFocus({ run, check });
  const pinned = await enterAndBack({ run, check, press });
  await escapeClosesFirst({ run, check, press });
  await spaceShows({ run, check, press }, pinned);
  await historyKeys({ run, check, press, send });
  if (sidebarBack) await typeAhead(ctx, run);
  else console.log('skip  keyboard: type-ahead in the app sidebar needs it open');
  await paneLine({ run, check, press, send });
  await paneTravel({ run, check, press });
  await goTo({ run, check, press }, pinned);
  await goToKeepsKeys({ run, check, press, send });
  await tabKeys({ run, check, press });
  await noteChecks({ run, check, press, send });
  await noteArrows({ run, check, press });
  await paletteChecks({ run, check, press, send });
}

/**
 * An element leaving the page with focus on it (a PR's row as review mode
 * replaces the list) hands focus on rather than leaving it on <body>: here,
 * back to the list's tab stop. A stand-in element, so no forge is needed.
 */
async function goneUnderFocus({ run, check }) {
  const healed = await run(`
    const list = document.querySelector('[data-pane=list]');
    const gone = document.createElement('div');
    gone.tabIndex = -1;
    list?.append(gone);
    gone.focus();
    const held = document.activeElement === gone;
    gone.remove();
    await until(() => document.activeElement !== document.body);
    return {
      held,
      pane: document.activeElement?.closest('[data-pane]')?.dataset.pane ?? null,
      key: document.activeElement?.dataset.key ?? null,
    };
  `);
  check(
    healed.held && healed.pane === 'list' && healed.key,
    `keyboard: focus on an element leaving the page goes to its list's tab stop, not <body> (${JSON.stringify(healed)})`,
  );
}

const ENTER = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 };
const ESCAPE = { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 };

/**
 * A file opened while the last tab's close still eases the sidebar narrow
 * keeps the editor, on that file: the split holds expanded through the ease,
 * so the open must not read it as already shown. That editor closed too, the
 * app sidebar it folded is back; whether it is, for the checks that need it.
 * Both keys are sent from inside the page, Enter as the ease starts: over CDP
 * a busy machine could bring it after the ease.
 */
async function openWhileClosing({ run, check, press }) {
  const sidebar = `Math.round(document.getElementById('sidebar').getBoundingClientRect().width)`;
  // The last check's close may still be easing the sidebar back.
  const before = await run(`
    await until(() => window.__dashSmoke.useLayout.getState().motionPhase === null);
    return ${sidebar};
  `);
  const ready = await run(`
    allFiles(true);
    await until(() => fileRows().length >= 2);
    fileRows()[0].click();
    await until(() => tabs().length === 1 && editorInput());
    await until(() => window.__dashSmoke.useLayout.getState().motionPhase === null);
    const next = fileRows()[1];
    editorInput()?.focus();
    return { focused: document.activeElement === editorInput(), next: next?.dataset.key ?? null };
  `);
  if (
    !check(
      ready.focused && ready.next,
      `keyboard: an editor open on one file (${JSON.stringify(ready)})`,
    )
  )
    return false;
  const { modifiers, ...closeKey } = CLOSE;
  const closeInit = { ...closeKey, metaKey: modifiers === META, ctrlKey: modifiers === CTRL };
  const kept = await run(`
    const { useLayout } = window.__dashSmoke;
    const send = (init) =>
      document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
    const easing = new Promise((resolve) => {
      const off = useLayout.subscribe(({ motionPhase }) => {
        if (motionPhase !== 'easing') return;
        off();
        resolve();
      });
    });
    send(${JSON.stringify(closeInit)});
    await Promise.race([easing, wait(4000)]);
    fileRows().find((r) => r.dataset.key === ${JSON.stringify(ready.next)})?.focus();
    const atEnter = { motion: useLayout.getState().motionPhase, tabs: tabs() };
    send(${JSON.stringify(ENTER)});
    await wait(1500);
    // On a slow machine the editor may still be easing open, and the next close would meet that.
    await until(() => useLayout.getState().motionPhase === null);
    return { atEnter, tabs: tabs(), motion: useLayout.getState().motionPhase };
  `);
  check(
    kept.atEnter.motion === 'easing' &&
      kept.tabs.length === 1 &&
      ready.next.endsWith(`:f:${kept.tabs[0]}`),
    `keyboard: Enter on a file while the last tab's close eases keeps the editor, on that file (${JSON.stringify(kept)})`,
  );
  // As the next checks expect it: no editor, the sidebar at rest.
  await run(`editorInput()?.focus();`);
  await press(CLOSE);
  const after = await run(`
    await until(() => !strip() && window.__dashSmoke.useLayout.getState().motionPhase === null);
    allFiles(false);
    await until(() => Math.abs(${sidebar} - ${before}) <= 2);
    return ${sidebar};
  `);
  return check(
    Math.abs(after - before) <= 2,
    `keyboard: closing the last tab, opening another file while that eases and closing that too gives the app sidebar back its width (${before}px before, ${after}px after)`,
  );
}

/** Enter on a file row pins it and moves focus into the editor; Escape goes back to the row, then closes the editor. */
async function enterAndBack({ run, check, press }) {
  const row = await run(`
    allFiles(true);
    await until(() => fileRows().length >= 1);
    const row = fileRows()[0];
    row?.focus();
    return { key: row?.dataset.key ?? null, focused: !!row && document.activeElement === row };
  `);
  if (!check(row.focused, `keyboard: a file row takes focus (${JSON.stringify(row)})`)) return null;

  await press(ENTER);
  const entered = await run(`
    const inEditor = () => !!document.activeElement?.closest('[data-pane^="editor:"] .monaco-editor');
    await until(() => inEditor() && tabs().length === 1);
    return { inEditor: inEditor(), tabs: tabs() };
  `);
  check(
    entered.inEditor && entered.tabs.length === 1 && !entered.tabs[0].endsWith('(preview)'),
    `keyboard: Enter on a file opens it kept, with focus in its Monaco editor, not the tab strip (${JSON.stringify(entered)})`,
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
  return row.key.split(':f:')[1];
}

const SPACE = { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' };

/** What the editor opens over its text, each as a person opens it, and its mark on the page. */
const EDITOR_WIDGETS = [
  {
    name: 'suggest',
    open: { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, modifiers: CTRL },
    shown: `!!document.querySelector('[data-pane^="editor:"] .suggest-widget.visible')`,
  },
  {
    name: 'find',
    open: {
      key: 'f',
      code: 'KeyF',
      windowsVirtualKeyCode: 70,
      modifiers: process.platform === 'darwin' ? META : CTRL,
    },
    shown: `!!document.querySelector('[data-pane^="editor:"] .find-widget.visible')`,
  },
  {
    // Monaco's own hover chord starts with Dash's palette chord: shown by its action.
    name: 'hover',
    action: 'editor.action.showHover',
    shown: `!!document.querySelector('.monaco-hover:not(.hidden)')`,
  },
];

/**
 * Escape with something open in the editor (suggest, find, a hover) closes
 * that and leaves focus in the editor; only the next Escape goes back to the
 * file's row. The hover is the one Monaco closes without stopping the key.
 */
async function escapeClosesFirst({ run, check, press }) {
  const row = await run(`
    allFiles(true);
    await until(() => fileRows().length >= 1);
    const row = fileRows().find((r) => r.dataset.key.endsWith('.ts'));
    row?.focus();
    return { key: row?.dataset.key ?? null, focused: !!row && document.activeElement === row };
  `);
  if (!check(row.focused, `keyboard: a TypeScript file's row takes focus (${JSON.stringify(row)})`))
    return;
  const inEditor = `!!document.activeElement?.closest('[data-pane^="editor:"] .monaco-editor')`;
  const onRow = `document.activeElement?.dataset.key === ${JSON.stringify(row.key)}`;

  for (const widget of EDITOR_WIDGETS) {
    await press(ENTER);
    const entered = await run(
      `await until(() => ${inEditor}); await wait(300); return ${inEditor};`,
    );
    if (!check(entered, `keyboard: Enter on a file puts focus in its editor (${widget.name})`))
      break;
    if (widget.open) await press(widget.open);
    else
      await run(`
        const ed = window.__dashSmoke.monaco.editor.getEditors().find((e) => e.hasTextFocus());
        // A name before a paren: one the TypeScript worker has a hover for.
        const [name] = ed?.getModel()?.findMatches('[A-Za-z_]+(?=[(])', false, true, false, null, false, 1) ?? [];
        if (name) ed.setPosition(name.range.getStartPosition());
        ed?.trigger('smoke', ${JSON.stringify(widget.action)}, {});
      `);
    const opened = await run(`await until(() => ${widget.shown}); return ${widget.shown};`);
    if (!check(opened, `keyboard: the editor's ${widget.name} opens`)) break;

    await press(ESCAPE);
    const closed = await run(`
      await until(() => !(${widget.shown}));
      await wait(300);
      return { shown: ${widget.shown}, inEditor: ${inEditor}, at: document.activeElement?.dataset.key ?? null };
    `);
    check(
      !closed.shown && closed.inEditor,
      `keyboard: Escape with the editor's ${widget.name} open closes it, focus kept in the editor (${JSON.stringify(closed)})`,
    );

    await press(ESCAPE);
    const back = await run(`await until(() => ${onRow}); return ${onRow};`);
    check(back, `keyboard: the next Escape, ${widget.name} closed, goes back to the file's row`);
  }

  await press(ESCAPE);
  await run(`await until(() => !strip()); allFiles(false); await wait(400);`);
}

/**
 * Space on a change previews it with focus kept on its row; Space again hides the preview.
 * The change is one other than `pinned`: the editor reopens with its kept tab, which Space only shows.
 */
async function spaceShows({ run, check, press }, pinned) {
  const row = await run(`
    allFiles(false);
    await until(() => fileRows().length >= 2);
    const row = fileRows().find((r) => !r.dataset.key.endsWith(':f:' + ${JSON.stringify(pinned)}));
    row?.focus();
    return { key: row?.dataset.key ?? null, focused: !!row && document.activeElement === row };
  `);
  if (!check(row.focused, `keyboard: a change's row takes focus (${JSON.stringify(row)})`)) return;
  const onRow = `document.activeElement?.dataset.key === ${JSON.stringify(row.key)}`;
  const preview = `tabs().includes(${JSON.stringify(`${row.key.split(':f:')[1]} (preview)`)})`;

  await press(SPACE);
  const shown = await run(`
    await until(() => ${preview});
    await wait(400);
    return { tabs: tabs(), preview: ${preview}, onRow: ${onRow} };
  `);
  check(
    shown.preview && shown.onRow,
    `keyboard: Space on a change shows it as a preview, focus kept on its row (${JSON.stringify(shown)})`,
  );

  await press(SPACE);
  const hidden = await run(`
    await until(() => !${preview});
    await wait(400);
    return { tabs: tabs(), preview: ${preview}, onRow: ${onRow} };
  `);
  check(
    !hidden.preview && hidden.onRow,
    `keyboard: Space again on the change its preview shows hides it, focus kept (${JSON.stringify(hidden)})`,
  );
}

const DOWN = { key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 };
const RIGHT = { key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 };

/** History: ↓ → ↓ Enter from the first commit opens the second commit's first file, focus in the editor. */
async function historyKeys({ run, check, press, send }) {
  // A tab's text holds its label twice (one sizes it) and maybe a count; Radix Tabs select on mousedown.
  const view = (name) => `{
    const tab = [...document.querySelectorAll('[role=tab]')].find((t) => t.innerText.trim().startsWith('${name}'));
    const o = { bubbles: true, cancelable: true, button: 0, buttons: 1, pointerType: 'mouse', isPrimary: true };
    tab?.dispatchEvent(new PointerEvent('pointerdown', o));
    tab?.dispatchEvent(new MouseEvent('mousedown', o));
    tab?.dispatchEvent(new MouseEvent('click', o));
  }`;
  const historyRows = `[...document.querySelectorAll('[role=tree][aria-label=History] [role=treeitem]')]`;
  const start = await run(`
    ${view('History')}
    await until(() => ${historyRows}.length >= 2);
    const first = ${historyRows}[0];
    first?.focus();
    return { rows: ${historyRows}.map((r) => r.dataset.key), focused: !!first && document.activeElement === first };
  `);
  if (
    !check(
      start.focused,
      `keyboard: History lists commits, the first focused (${JSON.stringify(start)})`,
    )
  )
    return;
  await press(DOWN);
  await press(RIGHT);
  const unfolded = await run(`
    await until(() => document.activeElement?.getAttribute('aria-expanded') === 'true' && ${historyRows}.some((r) => r.dataset.key.startsWith('f:')));
    return { at: document.activeElement?.dataset.key ?? null };
  `);
  await press(DOWN);
  const onFile = await run(`await wait(200); return document.activeElement?.dataset.key ?? null;`);
  await press(ENTER);
  const entered = await run(`
    const inEditor = () => !!document.activeElement?.closest('[data-pane^="editor:"] .monaco-editor');
    await until(() => inEditor() && tabs().length > 0);
    return { inEditor: inEditor(), tabs: tabs() };
  `);
  const file = onFile?.split(':').slice(2).join(':');
  check(
    unfolded.at === start.rows[1] &&
      onFile?.startsWith(`f:${start.rows[1].slice(2)}:`) &&
      entered.inEditor &&
      entered.tabs.some((t) => t.startsWith(file)),
    `keyboard: in History ↓ → ↓ Enter opens the second commit's first file, focus in the editor (${JSON.stringify({ unfolded, onFile, entered })})`,
  );
  // A commit's card, open under the person's own mouse in a window they can reach, takes the
  // first Escape, as anything open does: the pointer leaves the rows first.
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 4, y: 4 });
  await run(`await until(() => !document.querySelector('[data-radix-popper-content-wrapper]'));`);
  // Back to the row, then the editor closed and Files shown, as it was found.
  await press(ESCAPE);
  const back = await run(`
    const onRow = () => document.activeElement?.dataset.key === ${JSON.stringify(onFile)};
    await until(onRow);
    const open = [...document.querySelectorAll('[data-radix-popper-content-wrapper]')].map((el) => el.innerText.slice(0, 80));
    return { onRow: onRow(), at: document.activeElement?.dataset.key ?? null, open };
  `);
  check(
    back.onRow,
    `keyboard: Escape in a commit's file returns to its row in History (${JSON.stringify(back)})`,
  );
  await press(ESCAPE);
  const closed = await run(`
    await until(() => !strip());
    const editor = !!strip();
    ${view('Files')}
    await wait(400);
    return { editor, tabs: tabs() };
  `);
  check(
    !closed.editor,
    `keyboard: a second Escape, from the commit's file, closes the editor (${JSON.stringify(closed)})`,
  );
}

/**
 * A letter typed on the app sidebar's task moves to the next row whose name
 * starts with it: the fixture's names share their first word, so one letter
 * (which cycles) is the search that tells its rows apart without a space.
 */
async function typeAhead(ctx, run) {
  const { check, send } = ctx;
  await appShown(ctx);
  const keys = await listedTasks(ctx, 2);
  const target =
    keys &&
    (await run(`
    const { projects, tasksByProject } = window.__dashSmoke.useProjects.getState();
    const names = new Map([
      ...projects.map((p) => ['p:' + p.id, p.name]),
      ...Object.values(tasksByProject).flat().map((t) => ['t:' + t.id, t.name]),
    ]);
    const rows = [...document.querySelectorAll('[role=tree][aria-label=Projects] [role=treeitem]')]
      .map((r) => r.dataset.key)
      .filter((key) => names.has(key));
    const from = ${JSON.stringify(keys[0])};
    const letter = names.get(from)[0];
    const at = rows.indexOf(from);
    const after = [...rows.slice(at + 1), ...rows.slice(0, at)];
    const key = after.find((k) => names.get(k).toLowerCase().startsWith(letter.toLowerCase())) ?? null;
    document.querySelector('[role=treeitem][data-key="' + from + '"]')?.focus();
    return { letter, key, from: document.activeElement?.dataset.key ?? null };
  `));
  if (
    !check(
      target?.key && target.from === keys[0],
      `keyboard: the app sidebar lists two tasks, the first focused (${JSON.stringify(target)})`,
    )
  )
    return;
  await send('Input.dispatchKeyEvent', {
    type: 'keyDown',
    key: target.letter,
    text: target.letter,
  });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: target.letter });
  const landed = await run(`await wait(300); return document.activeElement?.dataset.key ?? null;`);
  check(
    landed === target.key,
    `keyboard: a letter typed on a task in the app sidebar moves to the next row it starts (${JSON.stringify({ ...target, landed })})`,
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

const mac = process.platform === 'darwin';
const F6 = { key: 'F6', code: 'F6', windowsVirtualKeyCode: 117 };

/**
 * The terminal chord from a row goes to the agent and, again, back to that
 * row; F6 walks every shown pane (focus never on <body>); each direction
 * command (palette-only) from each pane lands in a pane or changes nothing.
 */
async function paneTravel({ run, check, press }) {
  const where = `({
    pane: document.activeElement?.closest('[data-pane]')?.dataset.pane ?? null,
    key: document.activeElement?.dataset.key ?? null,
    body: document.activeElement === document.body,
  })`;
  const row = await run(`
    const row = document.querySelector('[data-pane=list] [role=treeitem]');
    row?.focus();
    return ${where};
  `);
  if (
    !check(
      row.pane === 'list' && row.key,
      `keyboard: a list row takes focus (${JSON.stringify(row)})`,
    )
  )
    return;
  await press(TERMINAL);
  const there = await run(`await until(() => ${where}.pane === 'agent'); return ${where};`);
  await press(TERMINAL);
  const back = await run(
    `await until(() => ${where}.pane === 'list'); await wait(200); return ${where};`,
  );
  check(
    there.pane === 'agent' && back.pane === 'list' && back.key === row.key,
    `keyboard: the terminal chord goes to the agent, and again back to the row (${JSON.stringify({ row, there, back })})`,
  );

  const shown = await run(`
    return [...document.querySelectorAll('[data-pane]')]
      .filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; })
      .map((el) => el.dataset.pane)
      .filter((id) => id !== 'appSidebar');
  `);
  const walked = [];
  for (let i = 0; i < shown.length; i++) {
    await press(F6);
    walked.push(await run(`await wait(250); return ${where};`));
  }
  const reached = new Set(walked.map((w) => w.pane));
  check(
    shown.every((id) => reached.has(id)) && walked.every((w) => !w.body && w.pane),
    `keyboard: F6 walks every shown pane, focus never on <body> (${JSON.stringify({ shown, walked })})`,
  );

  const strays = [];
  for (const from of [...shown, 'appSidebar']) {
    for (const dir of ['left', 'right', 'up', 'down']) {
      const start = await run(`
        const pane = document.querySelector('[data-pane="${from}"]');
        const el = pane?.querySelector('.xterm-helper-textarea, ${EDITOR_INPUT}, [tabindex="0"]');
        el?.focus();
        return ${where};
      `);
      if (start.pane !== from) continue;
      const after = await run(
        `__dashSmoke.runCommand('pane.${dir}'); await wait(200); return ${where};`,
      );
      if (after.body || !after.pane) strays.push({ from, dir, after });
    }
  }
  check(
    strays.length === 0,
    `keyboard: each direction command from each pane lands in a pane or changes nothing (${JSON.stringify(strays)})`,
  );
  await run(`document.querySelector('[data-pane=list] [role=treeitem]')?.focus();`);
}

const SHIFT = 8;
/** Go to…: ⌘E on macOS, Ctrl+Shift+E elsewhere (the one that works from the terminal). */
const GO_TO = {
  key: mac ? 'e' : 'E',
  code: 'KeyE',
  windowsVirtualKeyCode: 69,
  modifiers: mac ? META : CTRL | SHIFT,
};
/** A plain letter, as typed. */
const letter = (c) => ({
  key: c,
  text: c,
  code: `Key${c.toUpperCase()}`,
  windowsVirtualKeyCode: c.toUpperCase().charCodeAt(0),
});

/**
 * Go to… from the agent terminal lists the task's places; H picks History
 * with focus on its row, and Escape in the box gives focus back where it was.
 * C from the terminal shows Files on the changes; from a change's row Space
 * previews, Enter goes into the editor and Escape comes back to it, the
 * spec's chain end to end. S lands in the shell drawer. `pinned`: the
 * change Enter kept open earlier.
 */
async function goTo({ run, check, press }, pinned) {
  const box = `document.querySelector('[role=dialog][aria-label="Go to"]')`;
  const rows = `[...(${box}?.querySelectorAll('[cmdk-item]') ?? [])].map((r) => r.textContent)`;
  const focused = `({
    pane: document.activeElement?.closest('[data-pane]')?.dataset.pane ?? null,
    role: document.activeElement?.getAttribute('role') ?? null,
    tree: document.activeElement?.closest('[role=tree]')?.getAttribute('aria-label') ?? null,
    key: document.activeElement?.dataset.key ?? null,
  })`;
  await run(`agentInput()?.focus();`);
  await press(GO_TO);
  const listed = await run(`await until(() => ${rows}.length > 0); return ${rows};`);
  check(
    ['TerminalT', 'FilesF', 'ChangesC', 'HistoryH', 'DetailsD', 'ShellS'].every((r) =>
      listed.includes(r),
    ),
    `keyboard: Go to… lists the task's places, each with its letter (${JSON.stringify(listed)})`,
  );
  // The fixture's branch has no PR: PRs is listed greyed, and its letter acts on nothing.
  const prs = `[...(${box}?.querySelectorAll('[cmdk-item]') ?? [])].find((r) => r.textContent === 'PRsP')`;
  await press(letter('p'));
  const refused = await run(`
    await wait(100);
    return {
      greyed: ${prs}?.getAttribute('data-disabled') === 'true',
      nudged: !!${prs}?.hasAttribute('data-nudge'),
      open: !!${box},
      inBox: !!${box}?.contains(document.activeElement),
    };
  `);
  check(
    refused.greyed && refused.nudged && refused.open && refused.inBox,
    `keyboard: Go to…'s greyed PRs shakes on P, and the box stays open with the focus (${JSON.stringify(refused)})`,
  );
  await press(ESCAPE);
  const kept = await run(`
    await until(() => !${box});
    await wait(200);
    return { open: !!${box}, agent: document.activeElement === agentInput() };
  `);
  check(
    !kept.open && kept.agent,
    `keyboard: Escape closes Go to… and gives focus back to the terminal (${JSON.stringify(kept)})`,
  );
  await press(GO_TO);
  await run(`await until(() => ${rows}.length > 0);`);
  await press(GO_TO);
  const toggled = await run(`
    await until(() => !${box});
    await wait(200);
    return { open: !!${box}, agent: document.activeElement === agentInput() };
  `);
  check(
    !toggled.open && toggled.agent,
    `keyboard: Go to…'s chord again closes it, focus back in the terminal (${JSON.stringify(toggled)})`,
  );
  await press(GO_TO);
  await run(`await until(() => ${rows}.length > 0);`);
  await press(letter('h'));
  const history = await run(`
    await until(() => ${focused}.tree === 'History');
    return ${focused};
  `);
  check(
    history.pane === 'list' && history.role === 'treeitem' && history.tree === 'History',
    `keyboard: Go to… and H from the terminal show History, focus on its row (${JSON.stringify(history)})`,
  );
  await run(`agentInput()?.focus();`);
  await press(GO_TO);
  await run(`await until(() => ${rows}.length > 0);`);
  await press(letter('c'));
  const files = await run(`
    await until(() => ${focused}.role === 'treeitem' && ${focused}.tree !== 'History');
    await wait(200);
    return ${focused};
  `);
  if (
    !check(
      files.pane === 'list' && files.role === 'treeitem' && files.tree !== 'History',
      `keyboard: Go to… and C show Files on the changes, focus on a row of its list (${JSON.stringify(files)})`,
    )
  )
    return;
  const row = await run(`
    // Space only shows a file open as a kept tab: a change other than the one Enter pinned.
    const free = (key) => key?.includes(':f:') && !key.endsWith(':f:' + ${JSON.stringify(pinned)});
    if (!free(document.activeElement?.dataset.key)) fileRows().find((r) => free(r.dataset.key))?.focus();
    return ${focused};
  `);
  const file = row.key?.split(':f:')[1];
  await press(SPACE);
  const shown = await run(`
    await until(() => tabs().includes(${JSON.stringify(`${file} (preview)`)}));
    return { tabs: tabs(), at: ${focused}.key };
  `);
  await press(ENTER);
  const entered = await run(`
    await until(() => ${focused}.pane?.startsWith('editor:'));
    return ${focused};
  `);
  await press(ESCAPE);
  const back = await run(`
    await until(() => ${focused}.key === ${JSON.stringify(row.key)});
    return ${focused};
  `);
  check(
    shown.at === row.key &&
      shown.tabs.includes(`${file} (preview)`) &&
      entered.pane?.startsWith('editor:') &&
      back.key === row.key,
    `keyboard: from that row, Space previews, Enter goes into the editor, Escape comes back (${JSON.stringify({ row, shown, entered, back })})`,
  );
  await press(ESCAPE);
  await run(`await until(() => !strip()); await wait(300);`);

  // S opens the shell drawer if it is closed and lands in it; closed again after.
  const drawerOpen = await run(`return !!document.querySelector('[data-pane=drawer] .xterm');`);
  await press(GO_TO);
  await run(`await until(() => ${rows}.length > 0);`);
  await press(letter('s'));
  const shell = await run(`
    await until(() => ${focused}.pane === 'drawer');
    return ${focused};
  `);
  check(
    shell.pane === 'drawer',
    `keyboard: Go to… and S land in the shell drawer (${JSON.stringify(shell)})`,
  );
  if (!drawerOpen) await run(`__dashSmoke.runCommand('terminal.toggleShell'); await wait(600);`);
  await run(`document.querySelector('[data-pane=list] [role=treeitem]')?.focus();`);
}

const TAB = { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 };

/**
 * Go to…'s letters reach its list however a person got there: a box opened
 * again while the last one still fades (whose late hand-back must leave the
 * new box its focus), after a Tab (the trap keeps it in the box), and after a
 * press inside the box and a key, where nothing in it shows the browser's
 * focus ring. Each ends with C picking Files.
 */
async function goToKeepsKeys({ run, check, press, send }) {
  const box = `document.querySelector('[role=dialog][aria-label="Go to"]')`;
  const rows = `(${box}?.querySelectorAll('[cmdk-item]').length ?? 0)`;
  const inBox = `({
    inBox: !!${box}?.contains(document.activeElement),
    ring: !!${box}?.contains(document.activeElement) && document.activeElement.matches(':focus-visible') && getComputedStyle(document.activeElement).outlineStyle !== 'none',
  })`;
  const picksChanges = async (label, before) => {
    await press(letter('c'));
    const after = await run(`
      const files = () => !!document.activeElement?.closest('[data-testid=changes] [role=treeitem]');
      await until(() => !${box} && files());
      return { box: !!${box}, files: files() };
    `);
    check(
      before.inBox && !before.ring && !after.box && after.files,
      `keyboard: ${label}, focus stays in Go to… without a ring and C shows Files on a row (${JSON.stringify({ before, after })})`,
    );
  };
  const open = async () => {
    // A failed pick leaves its box up: closed first, so each case starts alike.
    if (await run(`return !!${box};`)) await press(ESCAPE);
    await run(`await until(() => !${box}); await wait(400); agentInput()?.focus();`);
    await press(GO_TO);
    await run(`await until(() => ${rows} > 0);`);
  };

  await open();
  await press(ESCAPE);
  await run(`await wait(80);`);
  await press(GO_TO);
  // Past the faded box's unmount, when it hands focus back.
  await picksChanges(
    'opened again while the last box fades',
    await run(`await until(() => ${rows} > 0); await wait(600); return ${inBox};`),
  );

  await open();
  await press(TAB);
  await picksChanges('after a Tab', await run(`await wait(200); return ${inBox};`));

  await open();
  const at = await run(`
    const r = ${box}.querySelector('[cmdk-group-heading]').getBoundingClientRect();
    return { x: r.right - 8, y: r.top + r.height / 2, button: 'left', clickCount: 1 };
  `);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', buttons: 1, ...at });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', buttons: 0, ...at });
  await press(TAB);
  await picksChanges(
    'after a press inside the box and a key',
    await run(`await wait(200); return ${inBox};`),
  );
  if (await run(`return !!${box};`)) await press(ESCAPE);
  await run(`await until(() => !${box}); await wait(400);`);
  await run(`document.querySelector('[data-pane=list] [role=treeitem]')?.focus();`);
}

const NEXT_TAB = mac
  ? { key: '}', code: 'BracketRight', windowsVirtualKeyCode: 221, modifiers: META | SHIFT }
  : { key: 'PageDown', code: 'PageDown', windowsVirtualKeyCode: 34, modifiers: CTRL };
const REOPEN = {
  key: 'T',
  code: 'KeyT',
  windowsVirtualKeyCode: 84,
  modifiers: (mac ? META : CTRL) | SHIFT,
};

/** With two files open, the next-tab chord changes the active tab; a closed tab reopens. */
async function tabKeys({ run, check, press }) {
  const activeTab = `strip()?.querySelector('[role=tab][aria-selected=true]')?.getAttribute('aria-description') ?? null`;
  const open = await run(`
    allFiles(true);
    await until(() => fileRows().length >= 2);
    const [a, b] = fileRows();
    // Enter keeps each open, as a press only previews.
    for (const row of [a, b]) {
      row.focus();
      row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await until(() => tabs().some((t) => t === row.dataset.key.split(':f:')[1]));
    }
    await until(() => editorInput());
    await wait(400);
    editorInput()?.focus();
    return { tabs: tabs(), active: ${activeTab} };
  `);
  if (
    !check(
      open.tabs.length >= 2 && open.active,
      `keyboard: two files kept open in the editor (${JSON.stringify(open)})`,
    )
  )
    return;
  await press(NEXT_TAB);
  const stepped = await run(`
    await until(() => ${activeTab} !== ${JSON.stringify(open.active)});
    return { active: ${activeTab} };
  `);
  check(
    stepped.active && stepped.active !== open.active,
    `keyboard: the next-tab chord changes the active tab (${JSON.stringify({ open, stepped })})`,
  );
  await run(`editorInput()?.focus();`);
  await press(CLOSE);
  const closed = await run(`
    await until(() => !tabs().includes(${JSON.stringify(stepped.active)}));
    return { tabs: tabs() };
  `);
  await press(REOPEN);
  const reopened = await run(`
    await until(() => tabs().includes(${JSON.stringify(stepped.active)}));
    return { tabs: tabs(), active: ${activeTab} };
  `);
  check(
    !closed.tabs.includes(stepped.active) &&
      reopened.tabs.includes(stepped.active) &&
      reopened.active === stepped.active,
    `keyboard: a closed tab comes back on the reopen chord (${JSON.stringify({ closed, reopened })})`,
  );
  // As found: the editor closed, Changes shown.
  await run(`document.querySelector('[data-pane=list] [role=treeitem]')?.focus();`);
  await press(ESCAPE);
  await run(`await until(() => !strip()); allFiles(false); await wait(300);`);
}

/** ⌘. (Ctrl+. elsewhere): a note on the cursor's lines. */
const NOTE = {
  key: '.',
  code: 'Period',
  windowsVirtualKeyCode: 190,
  modifiers: mac ? META : CTRL,
};
const SUBMIT = {
  key: 'Enter',
  code: 'Enter',
  windowsVirtualKeyCode: 13,
  modifiers: mac ? META : CTRL,
};

/**
 * In the editor ⌘. opens the composer on the cursor's line, ⌘↵ saves the
 * note and gives the keys back to the code; ⌘. on it opens its menu, Edit
 * turns it into the composer, ⌘⇧↵ saves it and types it into the agent's
 * prompt, where focus goes for its Enter. Escape in a composer cancels back
 * to the line. Send notes focuses the editor tray's Send all, and Escape
 * there gives the keys back to the code; ⌘. on another line with a draft
 * open goes back to the draft.
 */
async function noteChecks({ run, check, press, send }) {
  const helpers = `
    const code = () => window.__dashSmoke.monaco.editor.getEditors().find((e) => e.hasTextFocus());
    const field = () => document.querySelector('[data-diff-comment-input]');
    const menu = () => document.querySelector('[role=dialog][aria-label="Note"]');
    const notes = () => Object.values(window.__dashSmoke.useCommentsStore.getState().byFile).flat();
  `;
  const at = await run(`${helpers}
    allFiles(true);
    await until(() => fileRows().length >= 1);
    const row = fileRows()[0];
    row.focus();
    row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await until(() => code());
    await wait(400);
    const ed = code();
    ed?.setPosition({ lineNumber: 1, column: 1 });
    return { path: row.dataset.key.split(':f:')[1], focused: !!ed };
  `);
  if (!check(at.focused, `keyboard: a file open with the keys in its code (${JSON.stringify(at)})`))
    return;

  await press(NOTE);
  const composing = await run(`${helpers}
    await until(() => field() === document.activeElement);
    return { field: field() === document.activeElement };
  `);
  await send('Input.insertText', { text: 'smoke note' });
  await press(SUBMIT);
  const saved = await run(`${helpers}
    await until(() => !field() && notes().some((n) => n.text === 'smoke note'));
    await wait(200);
    const note = notes().find((n) => n.text === 'smoke note');
    return { line: note?.startLine ?? null, back: !!code(), at: code()?.getPosition()?.lineNumber ?? null };
  `);
  check(
    composing.field && saved.line === 1 && saved.back && saved.at === 1,
    `keyboard: ⌘. opens the composer on the line, ⌘↵ saves the note and gives the keys back there (${JSON.stringify({ composing, saved })})`,
  );

  // Send notes opens the editor's tray on Send all; Escape gives the keys back to the code.
  await run(`window.__dashSmoke.runCommand('notes.send');`);
  const tray = await run(`
    const sendAll = () => [...document.querySelectorAll('[role=dialog] button')].find((b) => b.textContent.trim() === 'Send all');
    await until(() => sendAll() && document.activeElement === sendAll());
    return { sendAll: !!sendAll() && document.activeElement === sendAll() };
  `);
  await press(ESCAPE);
  const trayGone = await run(`${helpers}
    await until(() => code());
    return { code: !!code(), at: code()?.getPosition()?.lineNumber ?? null };
  `);
  check(
    tray.sendAll && trayGone.code && trayGone.at === 1,
    `keyboard: Send notes focuses the tray's Send all, and Escape gives the keys back to the code (${JSON.stringify({ tray, trayGone })})`,
  );

  // ⌘. elsewhere with a draft open goes back to the draft, its text kept.
  await run(`${helpers}
    window.__dashSmokeCode = code();
    code()?.setPosition({ lineNumber: 2, column: 1 });
  `);
  await press(NOTE);
  await run(`${helpers} await until(() => field() === document.activeElement);`);
  await send('Input.insertText', { text: 'half typed' });
  await run(`${helpers}
    const ed = window.__dashSmokeCode;
    delete window.__dashSmokeCode;
    ed?.focus();
    ed?.setPosition({ lineNumber: 1, column: 1 });
    await until(() => code());
  `);
  await press(NOTE);
  const draft = await run(`${helpers}
    await until(() => field() === document.activeElement);
    await wait(200);
    return { field: field() === document.activeElement, text: field()?.value ?? null, menu: !!menu() };
  `);
  check(
    draft.field && draft.text === 'half typed' && !draft.menu,
    `keyboard: ⌘. on another line with a draft open goes back to the draft, its text kept (${JSON.stringify(draft)})`,
  );
  await press(ESCAPE);
  await run(
    `${helpers} await until(() => !field() && code()); code()?.setPosition({ lineNumber: 1, column: 1 });`,
  );

  await press(NOTE);
  const menuShown = await run(`${helpers}
    await until(() => menu()?.contains(document.activeElement));
    return [...(menu()?.querySelectorAll('[cmdk-item]') ?? [])].map((r) => r.textContent);
  `);
  check(
    ['Edit', 'Send to agent', 'Delete'].every((a) => menuShown.includes(a)),
    `keyboard: ⌘. on a note opens its menu (${JSON.stringify(menuShown)})`,
  );
  await press(ESCAPE);
  const menuGone = await run(`${helpers}
    await until(() => !menu() && code());
    return { menu: !!menu(), line: code()?.getPosition()?.lineNumber ?? null };
  `);
  check(
    !menuGone.menu && menuGone.line === 1,
    `keyboard: Escape closes the note's menu and gives the keys back to the line (${JSON.stringify(menuGone)})`,
  );
  await press(NOTE);
  await run(`${helpers} await until(() => menu()?.contains(document.activeElement));`);
  await press(ENTER);
  await run(`${helpers}
    await until(() => field() === document.activeElement);
    field().select();
  `);
  await send('Input.insertText', { text: 'smoke edited' });
  await press({ ...SUBMIT, modifiers: SUBMIT.modifiers | SHIFT });
  const sent = await run(`${helpers}
    await until(() => !field() && notes().some((n) => n.text === 'smoke edited' && n.sent));
    const note = notes().find((n) => n.text === 'smoke edited');
    await until(() => document.activeElement === agentInput());
    return { text: note?.text ?? null, sent: note?.sent ?? null, agent: document.activeElement === agentInput() };
  `);
  check(
    sent.text === 'smoke edited' && sent.sent === true && sent.agent,
    `keyboard: Edit from the menu, then ⌘⇧↵ saves the note and types it into the agent's prompt, focus there (${JSON.stringify(sent)})`,
  );

  // Back to the code as a person would: Go to… and E.
  await press(GO_TO);
  await run(
    `await until(() => document.querySelector('[role=dialog][aria-label="Go to"] [cmdk-item]'));`,
  );
  await press(letter('e'));
  // Its last line's end, off the note's line.
  const spot = await run(`${helpers}
    await until(() => code());
    await wait(300);
    const m = code()?.getModel();
    const p = m && { lineNumber: m.getLineCount(), column: m.getLineMaxColumn(m.getLineCount()) };
    if (p) code().setPosition(p);
    return p;
  `);
  await press(NOTE);
  await run(`${helpers} await until(() => field() === document.activeElement);`);
  await press(ESCAPE);
  const cancelled = await run(`${helpers}
    await until(() => !field() && code());
    return { field: !!field(), at: code()?.getPosition() ?? null };
  `);
  check(
    !!spot &&
      spot.lineNumber > 1 &&
      !cancelled.field &&
      JSON.stringify(cancelled.at) === JSON.stringify(spot),
    `keyboard: Escape in the composer cancels and gives the keys back where they were (${JSON.stringify({ spot, ...cancelled })})`,
  );

  await goToNotes({ run, check, press }, helpers, at.path);

  // As found: no notes, the editor closed.
  await run(`${helpers}
    for (const n of notes()) window.__dashSmoke.useCommentsStore.getState().remove(n.id);
    document.querySelector('[data-pane=list] [role=treeitem]')?.focus();
  `);
  await press(ESCAPE);
  await run(`await until(() => !strip()); allFiles(false); await wait(300);`);
}

/**
 * Go to…'s N lists the view's notes, a sent one dimmed; Escape steps back to
 * the places, on Notes, and again closes the box, focus back in the terminal.
 * Enter on a note in another file opens it, its line selected and its menu
 * open, and Escape closes the menu back to the code. `firstPath`: the file of
 * the sent note noteChecks left.
 */
async function goToNotes({ run, check, press }, helpers, firstPath) {
  const box = `document.querySelector('[role=dialog][aria-label="Go to"]')`;
  const rows = `[...(${box}?.querySelectorAll('[cmdk-item]') ?? [])]`;
  const listing = `({
    heading: ${box}?.querySelector('[cmdk-group-heading]')?.textContent ?? null,
    rows: ${rows}.map((r) => ({ text: r.textContent, dimmed: r.classList.contains('text-ink-3'), active: r.getAttribute('data-selected') === 'true' })),
  })`;
  const other = await run(`${helpers}
    // A file of the fixture's with a second line, the sent note's or not.
    const path = ${JSON.stringify(firstPath)} === 'src/app.ts' ? 'README.md' : 'src/app.ts';
    window.__dashSmoke.useCommentsStore.getState().addComment({ filePath: path, startLine: 2, endLine: 2, text: 'smoke other\\nsecond line', viewScope: 'live', kind: 'note' });
    agentInput()?.focus();
    return path;
  `);
  const base = (p) => p.slice(p.lastIndexOf('/') + 1);
  await press(GO_TO);
  await run(`await until(() => ${rows}.length > 0);`);
  await press(letter('n'));
  const listed = await run(`
    await until(() => ${listing}.heading === 'Notes');
    await wait(100);
    return ${listing};
  `);
  const edited = listed.rows.find((r) => r.text === `smoke edited${base(firstPath)}:1`);
  const fresh = listed.rows.find((r) => r.text === `smoke other${base(other)}:2`);
  check(
    listed.rows.length === 2 && edited?.dimmed && fresh && !fresh.dimmed,
    `keyboard: Go to… and N list the view's notes by text and place, the sent one dimmed (${JSON.stringify(listed)})`,
  );
  await press(ESCAPE);
  const back = await run(`
    await until(() => ${listing}.heading === 'Go to');
    await wait(100);
    return { open: !!${box}, active: ${listing}.rows.find((r) => r.active)?.text ?? null };
  `);
  await press(ESCAPE);
  const closed = await run(`
    await until(() => !${box});
    await wait(200);
    return { open: !!${box}, agent: document.activeElement === agentInput() };
  `);
  check(
    back.open && back.active === 'NotesN' && !closed.open && closed.agent,
    `keyboard: Escape in Go to…'s notes goes back to its places on Notes, and again closes it, focus back in the terminal (${JSON.stringify({ back, closed })})`,
  );

  await press(GO_TO);
  await run(`await until(() => ${rows}.length > 0);`);
  await press(letter('n'));
  await run(`await until(() => ${listing}.heading === 'Notes');`);
  // The other file's note: ↓ until it is the active row.
  for (let i = 0; i < 2; i++) {
    const active = await run(`return ${listing}.rows.find((r) => r.active)?.text ?? null;`);
    if (active?.startsWith('smoke other')) break;
    await press(DOWN);
  }
  await press(ENTER);
  const landed = await run(`${helpers}
    await until(() => !${box} && menu()?.contains(document.activeElement));
    await wait(200);
    return {
      box: !!${box},
      menu: [...(menu()?.querySelectorAll('[cmdk-item]') ?? [])].map((r) => r.textContent),
      tab: tabs().some((t) => t.startsWith(${JSON.stringify(other)})),
    };
  `);
  await press(ESCAPE);
  const inCode = await run(`${helpers}
    await until(() => !menu() && code());
    return { menu: !!menu(), line: code()?.getPosition()?.lineNumber ?? null };
  `);
  check(
    !landed.box && landed.menu.includes('Edit') && landed.tab && !inCode.menu && inCode.line === 2,
    `keyboard: Enter on a note in Go to… opens its file on its line with its menu, and Escape gives the keys to the code there (${JSON.stringify({ other, landed, inCode })})`,
  );
}

const UP = { key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 };

/**
 * The arrows stop on a note's bubble between code lines: ↓ from the line
 * above it puts focus on the bubble (the editor still the focused pane),
 * Enter opens its menu and Escape closes it back to the bubble, Escape there
 * goes back to the line; ⌘. there opens the menu as Enter does; ↓ again
 * from the bubble goes on to the line below at the column it left, and ↑ from that line comes back to it. ⇧↓ selects
 * through it, and ↓ with suggest open stays in suggest.
 */
async function noteArrows({ run, check, press }) {
  const helpers = `
    const code = () => window.__dashSmoke.monaco.editor.getEditors().find((e) => e.hasTextFocus());
    const menu = () => document.querySelector('[role=dialog][aria-label="Note"]');
    const notes = () => Object.values(window.__dashSmoke.useCommentsStore.getState().byFile).flat();
    const stop = () => document.querySelector('[data-zone-stop]');
    const where = () => {
      const at = document.activeElement;
      const ed = code();
      return {
        stop: !!at?.matches('[data-zone-stop]'),
        pane: at?.closest('[data-pane]')?.getAttribute('data-pane') ?? null,
        code: !!ed,
        at: ed?.getPosition() ?? null,
      };
    };
  `;
  const opened = await run(`${helpers}
    allFiles(true);
    const row = () => fileRows().find((r) => r.dataset.key.endsWith(':f:src/app.ts'));
    await until(() => row());
    row()?.focus();
    row()?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await until(() => code());
    window.__dashSmoke.useCommentsStore.getState().addComment({ filePath: 'src/app.ts', startLine: 2, endLine: 2, text: 'smoke arrows', viewScope: 'live', kind: 'note' });
    await until(() => stop());
    await wait(600);
    code()?.setPosition({ lineNumber: 1, column: 5 });
    return { shown: !!stop(), ...where() };
  `);
  if (
    !check(
      opened.shown && opened.code,
      `keyboard: a note's bubble shows under app.ts's first line (${JSON.stringify(opened)})`,
    )
  )
    return;

  await press(DOWN);
  const onBubble = await run(`${helpers} await until(() => where().stop); return where();`);
  check(
    onBubble.stop && onBubble.pane?.startsWith('editor:'),
    `keyboard: ↓ from the line above a note puts focus on its bubble, the editor still the pane (${JSON.stringify(onBubble)})`,
  );
  // With its text, as a keyboard sends it: a button acts on that, not on the bare keydown.
  await press({ ...ENTER, text: '\r' });
  const menuOpen = await run(`${helpers}
    await until(() => menu()?.contains(document.activeElement));
    return [...(menu()?.querySelectorAll('[cmdk-item]') ?? [])].map((r) => r.textContent);
  `);
  await press(ESCAPE);
  const menuShut = await run(
    `${helpers} await until(() => !menu() && where().stop); return { menu: !!menu(), ...where() };`,
  );
  check(
    menuOpen.includes('Edit') && !menuShut.menu && menuShut.stop,
    `keyboard: Enter on a bubble opens its note's menu, and Escape closes it back to the bubble (${JSON.stringify({ menuOpen, menuShut })})`,
  );
  await press(ESCAPE);
  const back = await run(`${helpers} await until(() => where().code); return where();`);
  check(
    back.code && back.at?.lineNumber === 1 && back.at?.column === 5,
    `keyboard: Escape on a bubble gives the keys back to the line it came from (${JSON.stringify(back)})`,
  );

  await press(DOWN);
  await run(`${helpers} await until(() => where().stop);`);
  await press(NOTE);
  const byChord = await run(`${helpers}
    await until(() => menu()?.contains(document.activeElement));
    return !!menu();
  `);
  await press(ESCAPE);
  const chordShut = await run(
    `${helpers} await until(() => !menu() && where().stop); return where();`,
  );
  check(
    byChord && chordShut.stop,
    `keyboard: ⌘. on a bubble opens its note's menu too, and Escape closes it back to the bubble (${JSON.stringify({ byChord, chordShut })})`,
  );
  await press(DOWN);
  const below = await run(`${helpers} await until(() => where().code); return where();`);
  check(
    below.code && below.at?.lineNumber === 2 && below.at?.column === 5,
    `keyboard: ↓ on a bubble goes on to the line below it, at the column it left (${JSON.stringify(below)})`,
  );
  await press(UP);
  const upOnto = await run(`${helpers} await until(() => where().stop); return where();`);
  await press(UP);
  const above = await run(`${helpers} await until(() => where().code); return where();`);
  check(
    upOnto.stop && above.at?.lineNumber === 1,
    `keyboard: ↑ from the line below a bubble stops on it, and again goes to the line above (${JSON.stringify({ upOnto, above })})`,
  );

  await press({ ...DOWN, modifiers: SHIFT });
  const selected = await run(`${helpers}
    await wait(200);
    const sel = code()?.getSelection();
    return { ...where(), sel: sel && { from: sel.startLineNumber, to: sel.endLineNumber } };
  `);
  check(
    selected.code && selected.sel?.from === 1 && selected.sel?.to === 2,
    `keyboard: ⇧↓ selects through a bubble without stopping on it (${JSON.stringify(selected)})`,
  );

  const suggesting = await run(`${helpers}
    code()?.setPosition({ lineNumber: 1, column: 1 });
    code()?.trigger('smoke', 'editor.action.triggerSuggest', {});
    const shown = () => !!document.querySelector('.monaco-editor .suggest-widget.visible');
    await until(shown);
    await wait(300);
    return shown();
  `);
  await press(DOWN);
  const inSuggest = await run(`${helpers}
    await wait(300);
    return { ...where(), suggest: !!document.querySelector('.monaco-editor .suggest-widget.visible') };
  `);
  check(
    suggesting && inSuggest.code && inSuggest.suggest && inSuggest.at?.lineNumber === 1,
    `keyboard: ↓ with suggest open stays in suggest (${JSON.stringify({ suggesting, inSuggest })})`,
  );
  await press(ESCAPE);

  // As found: no notes, the editor closed.
  await run(`${helpers}
    await until(() => !document.querySelector('.monaco-editor .suggest-widget.visible'));
    for (const n of notes()) window.__dashSmoke.useCommentsStore.getState().remove(n.id);
    document.querySelector('[data-pane=list] [role=treeitem]')?.focus();
  `);
  await press(ESCAPE);
  await run(`await until(() => !strip()); allFiles(false); await wait(300);`);
}

const CONTROL = { key: 'Control', code: 'ControlLeft', windowsVirtualKeyCode: 17 };
const CTRL_TAB = { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: CTRL };

/**
 * Ctrl+Tab held: the overlay lists the walk with the landing task selected
 * and nothing switches; Ctrl's release switches to that task, in a pane of
 * its own. cdp.mjs calls this once both fixture tasks have run.
 */
export async function switcherChecks({ inPage, check, send }) {
  // The fixture's Claude Code stub reports no activity, so no session reads
  // as live: two stand in for the walk, and go as the check ends.
  const seeded = await inPage(() => {
    const { useProjects, useRuntime } = window.__dashSmoke;
    const ids = Object.values(useProjects.getState().tasksByProject)
      .flat()
      .map((t) => t.id)
      .slice(0, 2);
    const was = useRuntime.getState().taskActivity;
    useRuntime.setState({
      taskActivity: { ...was, ...Object.fromEntries(ids.map((id) => [id, { state: 'idle' }])) },
    });
    return ids.filter((id) => !(id in was));
  });
  const unseed = () =>
    inPage((ids) => {
      const { useRuntime } = window.__dashSmoke;
      const rest = { ...useRuntime.getState().taskActivity };
      for (const id of ids) delete rest[id];
      useRuntime.setState({ taskActivity: rest });
    }, seeded);
  const read = () =>
    inPage(async () => {
      await new Promise((r) => setTimeout(r, 400));
      const overlay = document.querySelector('[aria-label="Switch task"]');
      return {
        active: window.__dashSmoke.useProjects.getState().activeTaskId,
        rows: overlay ? overlay.querySelectorAll('[data-key]').length : 0,
        landing: overlay?.querySelector('[data-selected=true]')?.dataset.key ?? null,
        pane: document.activeElement?.closest('[data-pane]')?.dataset.pane ?? null,
      };
    });
  const tab = async () => {
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...CTRL_TAB });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...CTRL_TAB });
  };
  const before = await read();
  await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...CONTROL, modifiers: CTRL });
  await tab();
  const first = await read();
  await tab();
  const held = await read();
  check(
    first.rows >= 2 &&
      first.landing &&
      first.landing !== before.active &&
      held.rows === first.rows &&
      held.landing &&
      held.active === before.active,
    `keyboard: Ctrl+Tab held lists the tasks, the landing one selected, and switches nothing (${JSON.stringify({ before, first, held })})`,
  );
  await tab();
  const landing = (await read()).landing;
  await send('Input.dispatchKeyEvent', { type: 'keyUp', ...CONTROL });
  const after = await inPage(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    for (let i = 0; i < 30 && !document.activeElement?.closest('[data-pane]'); i++) await wait(100);
    await wait(400);
    return {
      active: window.__dashSmoke.useProjects.getState().activeTaskId,
      overlay: !!document.querySelector('[aria-label="Switch task"]'),
      pane: document.activeElement?.closest('[data-pane]')?.dataset.pane ?? null,
    };
  });
  check(
    landing && after.active === landing && !after.overlay && after.pane,
    `keyboard: Ctrl's release lands on the highlighted task, focus in its pane (${JSON.stringify({ landing, after })})`,
  );
  await switcherScrolls({ inPage, check, send, tab });
  await unseed();
}

/**
 * A window too short for the walk's rows: the card stops at the window's
 * height and scrolls, the highlighted row in view at each step. Two steps
 * wrap back to the active task, so the release switches nothing.
 */
async function switcherScrolls({ inPage, check, send, tab }) {
  const { zoom } = (await send('Page.getLayoutMetrics')).cssVisualViewport;
  const width = await inPage(() => window.innerWidth);
  // Two 32px rows and the card's padding overflow a dialog's 86% of this.
  await send('Emulation.setDeviceMetricsOverride', {
    width: Math.round(width * zoom),
    height: Math.round(72 * zoom),
    deviceScaleFactor: 0,
    mobile: false,
  });
  const sight = () =>
    inPage(async () => {
      await new Promise((r) => setTimeout(r, 400));
      const scroller = document.querySelector('[aria-label="Switch task"] > div');
      const row = scroller?.querySelector('[data-selected=true]');
      if (!row) return null;
      const box = scroller.getBoundingClientRect();
      const at = row.getBoundingClientRect();
      return {
        overflows: scroller.scrollHeight > scroller.clientHeight,
        inView: at.top >= box.top - 0.5 && at.bottom <= box.bottom + 0.5,
        index: [...scroller.querySelectorAll('[data-key]')].indexOf(row),
      };
    });
  try {
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...CONTROL, modifiers: CTRL });
    await tab();
    const first = await sight();
    await tab();
    const second = await sight();
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...CONTROL });
    check(
      first?.overflows && first.inView && second?.inView && first.index !== second.index,
      `keyboard: a walk taller than the window scrolls, the highlighted row in view at each step (${JSON.stringify({ first, second })})`,
    );
  } finally {
    await send('Emulation.clearDeviceMetricsOverride');
  }
}

const PALETTE = { key: 'k', code: 'KeyK', windowsVirtualKeyCode: 75, modifiers: mac ? META : CTRL };
const FILES = mac
  ? { key: 'p', code: 'KeyP', windowsVirtualKeyCode: 80, modifiers: META }
  : { key: 'O', code: 'KeyO', windowsVirtualKeyCode: 79, modifiers: CTRL | SHIFT };

/**
 * The palette from the list: `>` lists the commands active there, each with
 * its chord where it has one; the file chord, a name and Enter open that file
 * with focus in the editor. Leaves the editor closed, as found.
 */
async function paletteChecks({ run, check, press, send }) {
  const box = `document.querySelector('[role=dialog][aria-label="Command palette"]')`;
  const expected = await run(`
    document.querySelector('[data-pane=list] [role=treeitem]')?.focus();
    return window.__dashSmoke.paletteRows();
  `);
  await press(PALETTE);
  await run(`await until(() => ${box}?.querySelector('input') === document.activeElement);`);
  await send('Input.insertText', { text: '>' });
  const listed = await run(`
    await wait(300);
    return [...${box}.querySelectorAll('[cmdk-item]')].map((el) => ({
      id: el.dataset.value,
      keys: el.querySelectorAll('kbd').length > 0,
    }));
  `);
  const want = expected.map((r) => ({ id: r.id, keys: r.keys !== null }));
  const byId = (list) => JSON.stringify([...list].sort((a, b) => a.id.localeCompare(b.id)));
  check(
    listed.length > 0 && byId(listed) === byId(want),
    `keyboard: > lists every listed command active in the pane it opened from, each with its chord where it has one (${listed.length} rows, ${want.length} commands${byId(listed) === byId(want) ? '' : `: ${byId(listed)} vs ${byId(want)}`})`,
  );
  await press(ESCAPE);
  await run(`await until(() => !${box});`);

  await press(FILES);
  await run(`await until(() => ${box}?.querySelector('input') === document.activeElement);`);
  await send('Input.insertText', { text: 'util.ts' });
  const row = await run(`
    await until(() => ${box}?.querySelector('[cmdk-item][data-selected=true]'));
    return ${box}?.querySelector('[cmdk-item][data-selected=true]')?.dataset.value ?? null;
  `);
  await press(ENTER);
  const opened = await run(`
    const inEditor = () => !!document.activeElement?.closest('[data-pane^="editor:"] .monaco-editor');
    await until(() => !${box} && inEditor());
    // Past the box's exit, when a dialog would hand focus back.
    await wait(500);
    const active = strip()?.querySelector('[role=tab][aria-selected=true]')?.getAttribute('aria-description') ?? null;
    return { box: !!${box}, editor: inEditor(), active };
  `);
  check(
    row === 'src/util.ts' && !opened.box && opened.editor && opened.active === row,
    `keyboard: the file chord, a name and Enter open that file with focus in the editor (${JSON.stringify({ row, ...opened })})`,
  );
  await run(`document.querySelector('[data-pane=list] [role=treeitem]')?.focus();`);
  await press(ESCAPE);
  await run(`await until(() => !strip()); await wait(300);`);
}
