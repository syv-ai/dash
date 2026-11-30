// A row's hover actions by keyboard (`HoverSwapSlot`), which the Node tests
// cannot run: Tab from a focused row lands on its first action with the
// actions shown (Chromium drops a focus whose target hides between the
// row's blur and its own focus, index.css), and Enter on it acts and hands
// the focus to the row that was below it (useRovingList's neighbour anchor). Staged, then unstaged again, so the
// files are left as the fixture made them. cdp.mjs calls this narrow on
// Files, on the fixture's first task, after treeFocus.mjs.

export async function swapActionChecks({ inPage, check, send }) {
  const run = (body) =>
    inPage(`async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const until = async (ok) => {
      for (let i = 0; i < 40 && !ok(); i++) await wait(100);
      return ok();
    };
    const rows = () => [...document.querySelectorAll('[data-testid=changes] [role=tree] [role=treeitem]')];
    const row = (key) => rows().find((r) => r.dataset.key === key);
    const focus = () => {
      const a = document.activeElement;
      const r = a?.closest('[role=treeitem]');
      const actions = r?.querySelector('.group\\\\/slot')?.lastElementChild;
      return {
        on: a === document.body ? 'body' : (a?.dataset.key ?? a?.getAttribute('aria-label')),
        row: r?.dataset.key ?? null,
        index: r ? rows().indexOf(r) : -1,
        shown: !!actions && actions.checkVisibility({ visibilityProperty: true }),
        first: !!actions && a === actions.querySelector('button'),
      };
    };
    ${body}
  }`);
  const press = async (k) => {
    await send('Input.dispatchKeyEvent', { type: k.text ? 'keyDown' : 'rawKeyDown', ...k });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...k });
  };
  const TAB = { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 };
  const ENTER = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' };
  const DOWN = { key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 };

  /** Keyboard-focus `section`'s src/app.ts (ArrowDown from the folder row above
   *  it), Tab to its first action, press Enter, and wait for it in `to`. */
  const act = async (section, to) => {
    const at = await run(`
      const folder = row('${section}:d:src');
      if (!(await until(() => row('${section}:f:src/app.ts')))) return null;
      folder.focus();
      return true;
    `);
    if (!at) return { at };
    await press(DOWN);
    const onRow = await run(`await wait(300); return focus();`);
    await press(TAB);
    const tabbed = await run(`await wait(300); return focus();`);
    if (!tabbed.first) return { onRow, tabbed };
    await press(ENTER);
    const after = await run(`
      await until(() => !row('${section}:f:src/app.ts') && row('${to}:f:src/app.ts'));
      await wait(400);
      return focus();
    `);
    return { onRow, tabbed, after };
  };

  const stage = await act('unstaged', 'staged');
  check(
    stage.onRow?.row === 'unstaged:f:src/app.ts' && stage.tabbed?.first && stage.tabbed.shown,
    `swap actions: Tab from a focused Files row lands on its first action, shown (${JSON.stringify(stage)})`,
  );
  check(
    stage.after?.on === stage.after?.row && stage.after?.row === 'unstaged:f:src/util.ts',
    `swap actions: Enter on Stage stages the file and focuses the file that was below it (${JSON.stringify(stage)})`,
  );
  const unstage = await act('staged', 'unstaged');
  check(
    unstage.tabbed?.first && unstage.after?.on === unstage.after?.row,
    `swap actions: Tab to Unstage and Enter unstages it again (${JSON.stringify(unstage)})`,
  );
  await run(`document.activeElement?.blur();`);
}
