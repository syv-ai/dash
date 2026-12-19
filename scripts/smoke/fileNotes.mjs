// A note on a whole file, as a person writes and reads one: the editor's header
// offers Note on this file, which (run as the palette would, it has no default chord) opens the composer named
// File with the keys in it; ⌘↵ saves it with no lines and gives the keys back
// to the code. Its bubble sits above line 1; ↑ from line 1 stops on it, Enter
// opens its menu and Escape goes back. The file's row counts it, Go to…'s N
// lists it by its file with no line, and Send to agent types `path (file):`
// into the agent's prompt and marks it sent. cdp.mjs calls this after the
// keyboard checks, on the fixture's first task, with no editor open; it
// leaves it so.

const mac = process.platform === 'darwin';
const META = 4;
const CTRL = 2;
const SHIFT = 8;
const SUBMIT = {
  key: 'Enter',
  code: 'Enter',
  windowsVirtualKeyCode: 13,
  modifiers: mac ? META : CTRL,
};
// With its text, as a keyboard sends it: a button takes Enter from the character.
const ENTER = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' };
const ESCAPE = { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 };
const UP = { key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 };
/** Go to…: ⌘E on macOS, Ctrl+Shift+E elsewhere (the one that works from the terminal). */
const GO_TO = {
  key: mac ? 'e' : 'E',
  code: 'KeyE',
  windowsVirtualKeyCode: 69,
  modifiers: mac ? META : CTRL | SHIFT,
};
const N = { key: 'n', text: 'n', code: 'KeyN', windowsVirtualKeyCode: 78 };

const TEXT = 'smoke file note';

export async function fileNoteChecks({ inPage, check, send }) {
  const run = (body) =>
    inPage(`async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const until = async (ok) => {
      for (let i = 0; i < 40 && !ok(); i++) await wait(100);
      return ok();
    };
    const { monaco, runCommand, sessionRegistry, useCommentsStore } = window.__dashSmoke;
    const code = () => monaco.editor.getEditors().find((e) => e.hasTextFocus());
    const field = () => document.querySelector('[data-diff-comment-input]');
    const menu = () => document.querySelector('[role=dialog][aria-label="Note"]');
    const notes = () => Object.values(useCommentsStore.getState().byFile).flat();
    const mine = () => notes().find((n) => n.text === ${JSON.stringify(TEXT)});
    const fileStop = () => document.querySelector('[data-zone-stop="0"]');
    const agentInput = () => document.querySelector('[data-pane=agent] .xterm-helper-textarea');
    const allFiles = (on) => {
      const s = [...document.querySelectorAll('[role=switch]')].find((el) => el.closest('label')?.textContent.includes('All files'));
      if (s && (s.getAttribute('aria-checked') === 'true') !== on) s.click();
    };
    const fileRows = () => [...document.querySelectorAll('[data-testid=changes] [role=treeitem][data-key*=":f:"]')];
    const goTo = () => document.querySelector('[role=dialog][aria-label="Go to"]');
    const goToRows = () => [...(goTo()?.querySelectorAll('[cmdk-item]') ?? [])].map((r) => r.textContent);
    ${body}
  }`);
  const press = async (k) => {
    await send('Input.dispatchKeyEvent', { type: k.text ? 'keyDown' : 'rawKeyDown', ...k });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...k });
  };

  const at = await run(`
    allFiles(true);
    await until(() => fileRows().length >= 1);
    const row = fileRows()[0];
    row.focus();
    row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await until(() => code());
    await wait(400);
    code()?.setPosition({ lineNumber: 1, column: 1 });
    const button = document.querySelector('[data-pane^="editor:"] button[aria-label="Note on this file"]');
    return {
      path: row.dataset.key.split(':f:')[1],
      focused: !!code(),
      button: button ? button.getAttribute('aria-disabled') !== 'true' : null,
    };
  `);
  if (
    !check(at.focused, `fileNotes: a file open with the keys in its code (${JSON.stringify(at)})`)
  )
    return;
  check(
    at.button === true,
    `fileNotes: the editor's header offers Note on this file (${JSON.stringify(at)})`,
  );

  await run(`runCommand('note.file');`);
  const composing = await run(`
    await until(() => field() === document.activeElement);
    const label = [...(field()?.closest('.zone-stop-host')?.querySelectorAll('.type-caption') ?? [])].map((el) => el.textContent);
    return { focused: field() === document.activeElement, label };
  `);
  check(
    composing.focused && composing.label.includes('File'),
    `fileNotes: Note on this file opens the composer named File with the keys in it (${JSON.stringify(composing)})`,
  );
  await send('Input.insertText', { text: TEXT });
  await press(SUBMIT);
  const saved = await run(`
    await until(() => !field() && mine());
    await until(() => code() && fileStop());
    await wait(300);
    const n = mine();
    const line1 = document.querySelector('.monaco-editor:not(.original-in-monaco-diff-editor) .view-lines .view-line');
    const lineTops = [...document.querySelectorAll('.monaco-editor:not(.original-in-monaco-diff-editor) .view-lines .view-line')].map((l) => l.getBoundingClientRect().top);
    const bubble = fileStop()?.closest('.zone-stop-host');
    return {
      startLine: n?.startLine, endLine: n?.endLine, back: !!code(),
      above: !!bubble && !!line1 && bubble.getBoundingClientRect().bottom <= Math.min(...lineTops) + 1,
      text: bubble?.textContent.includes(${JSON.stringify(TEXT)}) ?? false,
    };
  `);
  check(
    saved.startLine === null && saved.endLine === null && saved.back,
    `fileNotes: ⌘↵ saves the note with no lines and gives the keys back to the code (${JSON.stringify(saved)})`,
  );
  check(
    saved.above && saved.text,
    `fileNotes: its bubble sits above line 1 (${JSON.stringify(saved)})`,
  );

  await run(`code()?.setPosition({ lineNumber: 1, column: 1 });`);
  await press(UP);
  const onStop = await run(`
    await until(() => document.activeElement === fileStop());
    return document.activeElement === fileStop();
  `);
  await press(ENTER);
  const menuShown = await run(`
    await until(() => menu()?.contains(document.activeElement));
    return [...(menu()?.querySelectorAll('[cmdk-item]') ?? [])].map((r) => r.textContent);
  `);
  check(
    onStop && ['Edit', 'Send to agent', 'Delete'].every((a) => menuShown.includes(a)),
    `fileNotes: ↑ from line 1 stops on its bubble, and Enter opens its menu (${JSON.stringify({ onStop, menuShown })})`,
  );
  await press(ESCAPE);
  await run(`await until(() => !menu());`);
  await press(ESCAPE);

  const badge = await run(`
    await until(() => code());
    const row = fileRows().find((r) => r.dataset.key.endsWith(':f:' + ${JSON.stringify(at.path)}));
    return row?.querySelector('[aria-label^="1 note"]') ? true : (row?.innerText ?? null);
  `);
  check(badge === true, `fileNotes: its file's row counts it (${JSON.stringify(badge)})`);

  await run(`agentInput()?.focus();`);
  await press(GO_TO);
  await run(`await until(() => goToRows().length > 0);`);
  await press(N);
  const listed = await run(`
    await until(() => goTo()?.querySelector('[cmdk-group-heading]')?.textContent === 'Notes');
    await wait(100);
    return goToRows();
  `);
  const base = at.path.slice(at.path.lastIndexOf('/') + 1);
  check(
    listed.includes(`${TEXT}${base}`),
    `fileNotes: Go to…'s N lists it by its file, with no line (${JSON.stringify({ base, listed })})`,
  );
  await press(ENTER);
  await run(`await until(() => !goTo() && menu()?.contains(document.activeElement));`);

  // What reaches the agent's prompt: the session's input, as typed.
  await run(`
    const session = sessionRegistry.get(useCommentsStore.getState().taskId);
    window.__dashSmokeTyped = [];
    const write = session.writeInput.bind(session);
    session.writeInput = (t) => { window.__dashSmokeTyped.push(t); write(t); };
    window.__dashSmokeUnwrap = () => { session.writeInput = write; };
    [...menu().querySelectorAll('[cmdk-item]')].find((r) => r.textContent === 'Send to agent')?.click();
  `);
  const sent = await run(`
    await until(() => mine()?.sent && window.__dashSmokeTyped.length > 0);
    const typed = window.__dashSmokeTyped.join('');
    window.__dashSmokeUnwrap();
    delete window.__dashSmokeTyped;
    delete window.__dashSmokeUnwrap;
    return { sent: mine()?.sent ?? null, typed };
  `);
  check(
    sent.sent === true && sent.typed.includes(`${at.path} (file):`) && sent.typed.includes(TEXT),
    `fileNotes: Send to agent types \`path (file):\` into the agent's prompt and marks it sent (${JSON.stringify(sent)})`,
  );

  // As found: no notes, the editor closed.
  await run(`
    for (const n of notes()) useCommentsStore.getState().remove(n.id);
    document.querySelector('[data-pane=list] [role=treeitem]')?.focus();
  `);
  await press(ESCAPE);
  await run(
    `await until(() => !document.querySelector('[role=tablist][aria-label="Open files"]')); allFiles(false); await wait(300);`,
  );
}
