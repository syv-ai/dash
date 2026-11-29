// A tree's focus and reveal (`Tree`, D103), which the Node tests cannot run:
// the arrow keys move focus to the next row once it renders; a request to
// show a folder (a folder's editor tab) opens it and focuses its row; a
// project just created is revealed once its tree shows, and only then
// cleared. cdp.mjs calls
// this narrow on Files, on the fixture's first task. The stores are the
// app's own modules, imported from Vite (its root is
// src/renderer) by the URL the app loads them by.

export async function treeFocusChecks({ inPage, check, send }) {
  const run = (body) => inPage(`async () => {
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
