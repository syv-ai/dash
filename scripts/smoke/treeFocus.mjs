// A tree's focus and reveal (`Tree`, D103), which the Node tests cannot run:
// the arrow keys move focus to the next row once it renders; a row that
// leaves the tree hands the focus on, one scrolled out of view never does; a
// request to show a folder (a folder's editor tab) opens it and focuses its
// row; a project just created is revealed once its tree shows, and only then
// cleared. cdp.mjs calls this narrow on Files, on the fixture's first task.
// The stores are the app's own modules, imported from Vite (its root is
// src/renderer) by the URL the app loads them by.

import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export async function treeFocusChecks({ inPage, check, send }) {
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
    const rows = () => [...document.querySelectorAll('[data-testid=changes] [role=tree] [role=treeitem]')];
    const folder = () => rows().find((r) => r.dataset.key.endsWith(':d:src'));
    const open = () => folder()?.getAttribute('aria-expanded') ?? null;
    ${body}
  }`);

  const start = await run(`
    allFiles(true);
    if (!(await until(() => folder()))) return { folder: false };
    // Closed, so the reveal below has a branch to open.
    if (open() === 'true') folder().click();
    if (!(await until(() => open() === 'false'))) return { folder: false, open: open(), keys: rows().map((r) => r.dataset.key) };
    rows()[0].focus();
    return { folder: true, keys: rows().map((r) => r.dataset.key), focused: document.activeElement?.dataset.key ?? null };
  `);
  if (!check(start.folder, `tree: Files lists the fixture's src folder (${JSON.stringify(start)})`))
    return;
  const down = { key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 };
  await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...down });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', ...down });
  const moved = await run(`await wait(300); return document.activeElement?.dataset.key ?? null;`);
  check(
    start.focused === start.keys[0] && moved === start.keys[1],
    `tree: ArrowDown moves focus to the next row (${start.focused} → ${moved})`,
  );

  const press = async (k) => {
    await send('Input.dispatchKeyEvent', { type: k.text ? 'keyDown' : 'rawKeyDown', ...k });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...k });
  };
  const KEY = {
    right: { key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 },
    left: { key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 },
    end: { key: 'End', code: 'End', windowsVirtualKeyCode: 35 },
    space: { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' },
  };

  // ArrowRight opens the closed src folder, ArrowLeft closes it again.
  const closedAt = await run(`folder().focus(); return open();`);
  await press(KEY.right);
  const opened = await run(`await until(() => open() === 'true'); return open();`);
  await press(KEY.left);
  const closedAgain = await run(`await until(() => open() === 'false'); return open();`);
  check(
    closedAt === 'false' && opened === 'true' && closedAgain === 'false',
    `tree: ArrowRight opens a folder and ArrowLeft closes it (${closedAt} → ${opened} → ${closedAgain})`,
  );

  // On a tree taller than its window (the fixture's many/ open), closed
  // again however a check ends: tabs.mjs later waits on README's row.
  const many = `rows().find((r) => r.dataset.key.endsWith(':d:many'))`;
  try {
    // End: the last row, which wasn't rendered, scrolls in and takes the focus.
    const tall = await run(`
      if (!${many}) return null;
      if (${many}.getAttribute('aria-expanded') !== 'true') ${many}.click();
      await until(() => rows().some((r) => r.dataset.key.includes(':f:many/')));
      rows()[0].focus();
      return { lastRendered: rows().at(-1)?.dataset.key };
    `);
    await press(KEY.end);
    const end = await run(`
      await wait(500);
      return { focused: document.activeElement?.dataset.key ?? null, last: rows().at(-1)?.dataset.key };
    `);
    check(
      tall && end.focused && end.focused === end.last && end.focused !== tall.lastRendered,
      `tree: End on a tree taller than its window focuses its last row (${JSON.stringify({ tall, end })})`,
    );

    // A focused row scrolled out of the window, then removed (its file
    // deleted): the focus stays on the page and the list isn't scrolled to
    // its place. (Scrolled to the end, the list's end comes up by the one
    // row it lost; a refocus would scroll back up to many/.)
    const cwd = await run(`
      const { useProjects, selectActiveTask } = await import('/state/projects/index.ts');
      return selectActiveTask(useProjects.getState())?.path ?? null;
    `);
    const gone = cwd && join(cwd, 'many', 'a-gone.md');
    if (gone) writeFileSync(gone, '');
    const goneRow = `rows().find((r) => r.dataset.key.endsWith(':f:many/a-gone.md'))`;
    const out = await run(`
      const tree = document.querySelector('[data-testid=changes] [role=tree]');
      tree.scrollTop = 0; // End left it at the bottom; the new file sorts first in many/
      if (!(await until(() => ${goneRow}))) return null;
      const row = ${goneRow};
      row.focus();
      const rowHeight = row.getBoundingClientRect().height;
      tree.scrollTop = tree.scrollHeight;
      if (!(await until(() => !${goneRow} && document.activeElement === document.body))) return { out: false };
      await wait(300);
      return { out: true, scrollTop: tree.scrollTop, rowHeight };
    `);
    if (gone) rmSync(gone, { force: true });
    const after = await run(`
      const tree = document.querySelector('[data-testid=changes] [role=tree]');
      await wait(1500);
      const r = { onPage: document.activeElement === document.body, scrollTop: tree.scrollTop };
      tree.scrollTop = 0;
      await wait(300);
      return { ...r, removed: !${goneRow} };
    `);
    check(
      out?.out &&
        after.removed &&
        after.onPage &&
        Math.abs(after.scrollTop - out.scrollTop) <= out.rowHeight + 8,
      `tree: a focused row scrolled out of view, then removed, takes no focus back and isn't scrolled to (${JSON.stringify({ out, after })})`,
    );
  } finally {
    await run(`
      if (${many}?.getAttribute('aria-expanded') === 'true') ${many}.click();
      await wait(300);
    `);
  }

  // Space stages or unstages the focused file: its row leaves its section,
  // and the focus stays in the tree, on the row now at its place. Staging
  // src/app.ts adds Staged above, so the place holds its own staged row;
  // with both staged, unstaging app.ts leaves src/util.ts, below it, there.
  // Unstaging util.ts last leaves the files as the fixture made them.
  const fileRow = (section, file) =>
    `rows().find((r) => r.dataset.key === '${section}:f:src/${file}')`;
  /** Focus `section`'s `file`, press Space, and wait for it to land in `to`. */
  const space = async (section, file, to) => {
    const before = await run(`
      allFiles(false);
      if (!(await until(() => ${fileRow(section, file)}))) return null;
      const row = ${fileRow(section, file)};
      row.focus();
      await wait(50);
      return { index: rows().indexOf(row), at: document.activeElement?.dataset.key ?? null, keys: rows().map((r) => r.dataset.key) };
    `);
    if (!before) return { before };
    await press(KEY.space);
    const after = await run(`
      await until(() => !${fileRow(section, file)} && ${fileRow(to, file)});
      await wait(400);
      const a = document.activeElement;
      return { focused: a?.dataset.key ?? null, index: rows().indexOf(a), keys: rows().map((r) => r.dataset.key) };
    `);
    return { before, after };
  };
  const stageApp = await space('unstaged', 'app.ts', 'staged');
  check(
    stageApp.after?.index === stageApp.before?.index &&
      stageApp.after?.focused === stageApp.after?.keys[stageApp.before?.index],
    `tree: Space staging the focused file focuses the row now at its place (${JSON.stringify(stageApp)})`,
  );
  await space('unstaged', 'util.ts', 'staged');
  const unstageApp = await space('staged', 'app.ts', 'unstaged');
  check(
    unstageApp.after?.index === unstageApp.before?.index &&
      unstageApp.before?.keys[unstageApp.before.index + 1] === 'staged:f:src/util.ts' &&
      unstageApp.after?.focused === 'staged:f:src/util.ts',
    `tree: Space unstaging the focused file focuses the file below it, now at its place (${JSON.stringify(unstageApp)})`,
  );
  await space('staged', 'util.ts', 'unstaged');
  await run(`
    allFiles(true);
    await until(() => folder());
  `);

  const revealed = await run(`
    document.activeElement?.blur();
    const { useEditorTabs } = await import('/features/editor/editorTabsStore.ts');
    useEditorTabs.getState().requestExpandFolder('src');
    const opened = await until(() => open() === 'true');
    await until(() => document.activeElement === folder());
    const focused = document.activeElement === folder();
    useEditorTabs.setState({ expandFolder: null });
    folder()?.click();
    allFiles(false);
    await wait(400);
    return { opened, focused };
  `);
  check(
    revealed.opened && revealed.focused,
    `tree: a request to show a folder opens it and focuses its row (${JSON.stringify(revealed)})`,
  );

  // A project just created, with the app sidebar shown (its tree mounted):
  // its row comes into view and the signal clears. Folded to its rail (the
  // tree unmounted), the signal waits for the sidebar to show it. The
  // sidebar is left as it was found.
  const project = await run(`
    const { useProjects } = await import('/state/projects/projectsStore.ts');
    const { layout } = await import('/app/layout/layoutStore.ts');
    const tree = () => document.querySelector('[role=tree][aria-label=Projects]');
    const sidebar = async (show) => {
      if (!!tree() !== show) layout.actions.toggleSidebar();
      await until(() => !!tree() === show);
      await wait(1000);
    };
    const signal = () => useProjects.getState().justCreatedProjectId;
    const id = useProjects.getState().projects.at(-1)?.id;
    if (!id) return { id: null };
    const wasShown = !!tree();

    await sidebar(true);
    useProjects.getState().setJustCreatedProject(id);
    const cleared = await until(() => signal() === null);
    const row = tree()?.querySelector('[role=treeitem][data-key="p:' + id + '"]');
    const box = row?.getBoundingClientRect();
    const view = tree()?.getBoundingClientRect();
    const inView = !!box && !!view && box.top >= view.top && box.bottom <= view.bottom && box.height > 0;

    await sidebar(false);
    useProjects.getState().setJustCreatedProject(id);
    await wait(1000);
    const waited = signal();
    useProjects.getState().clearJustCreatedProject();

    await sidebar(wasShown);
    return { id, wasShown, cleared, inView, waited };
  `);
  check(
    project.id && project.cleared && project.inView,
    `tree: a project just created comes into view in the shown sidebar and its signal clears (${JSON.stringify(project)})`,
  );
  check(
    project.id && project.waited === project.id,
    `tree: with the sidebar folded, a project just created waits for it to show (${JSON.stringify(project)})`,
  );
}
