// The window narrowed, on the fixture's first task with both sidebars open
// and the editor closed: by the device metrics CDP emulates (the window's own
// bounds are main's; Electron's CDP has no Browser.setWindowBounds), in window
// pixels, which Dash's zoom scales to CSS ones. At 500 CSS px no sidebar is
// open under its least width; at the window's least width (main's
// `minWindowSize`, the shell's floor at this zoom) both sit on their rails
// beside the centre at its floor, the header fits, nothing scrolls the app
// sideways, and Settings, the widest dialog, and a toast fit the window.
// Widened again, the sidebars come back as they were, and so they do when the
// app is left narrow and loaded again wide, as a quit and a relaunch. cdp.mjs
// calls this in the app; it leaves the layout as it found it.

const SETTLE_MS = 1500;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** In the page: the shell's panels and what overflows, in CSS px. */
const measure = () => {
  const width = (id) =>
    Math.round(document.getElementById(id)?.getBoundingClientRect().width ?? -1);
  const header = document.querySelector('h1')?.closest('.titlebar-drag');
  const fits = (el) => {
    const r = el?.getBoundingClientRect();
    return !!r && r.width > 0 && r.left >= 0 && r.right <= window.innerWidth + 0.5;
  };
  return {
    inner: window.innerWidth,
    sidebar: width('sidebar'),
    main: width('main'),
    changes: width('changes'),
    appScrolls: document.documentElement.scrollWidth > window.innerWidth,
    headerFits: !!header && header.scrollWidth <= header.clientWidth,
    dialogFits: fits(document.querySelector('[role=dialog]')),
    toastFits: fits(document.querySelector('[data-sonner-toast]')),
  };
};

export async function narrowWindowChecks({ send, inPage, until, check, navigate }) {
  const { zoom } = (await send('Page.getLayoutMetrics')).cssVisualViewport;
  const { RAIL_PX, SHELL_MIN_PX } = await inPage(() => {
    const { RAIL_PX, SHELL_MIN_PX } = window.__dashSmoke;
    return { RAIL_PX, SHELL_MIN_PX };
  });
  const emulate = async (cssPx) => {
    await send('Emulation.setDeviceMetricsOverride', {
      width: Math.ceil(cssPx * zoom),
      height: 900,
      deviceScaleFactor: 0,
      mobile: false,
    });
    await sleep(SETTLE_MS);
    return inPage(measure);
  };
  const rail = (px) => Math.abs(px - RAIL_PX) <= 1;

  await inPage(async () => {
    const { layout, selectActiveTask, useProjects } = window.__dashSmoke;
    const cwd = selectActiveTask(useProjects.getState())?.path;
    if (cwd) layout.actions.closeEditor(cwd);
    await new Promise((r) => setTimeout(r, 1500));
  });
  const before = await inPage(measure);
  try {
    // Too narrow for the task sidebar beside the app sidebar's rail, where
    // the panel library's own clamp snapped the app sidebar open under its least.
    const mid = await emulate(500);
    check(
      rail(mid.sidebar) && rail(mid.changes) && !mid.appScrolls,
      `narrow window: at 500px both sidebars are on their rails, none open under its least width (${JSON.stringify(mid)})`,
    );

    const least = await emulate(SHELL_MIN_PX);
    check(
      rail(least.sidebar) &&
        rail(least.changes) &&
        least.main >= SHELL_MIN_PX - 2 * RAIL_PX - 1 &&
        !least.appScrolls &&
        least.headerFits,
      `narrow window: at its least width both sidebars are on their rails, the centre at its floor, the header fits and nothing scrolls (${JSON.stringify(least)})`,
    );

    await inPage(() => window.__dashSmoke.runCommand('app.settings'));
    await until(() => !!document.querySelector('[role=dialog]')?.innerText.includes('Settings'));
    await inPage(() => window.__dashSmoke.toast.info('Narrow window'));
    await until(() => !!document.querySelector('[data-sonner-toast]'));
    await sleep(SETTLE_MS);
    const overlays = await inPage(measure);
    check(
      overlays.dialogFits && overlays.toastFits,
      `narrow window: at its least width Settings and a toast fit the window (${JSON.stringify(overlays)})`,
    );
    await inPage(() => document.querySelector('[role=dialog] [aria-label=Close]')?.click());
    await until(() => !document.querySelector('[role=dialog]'));
  } finally {
    await send('Emulation.clearDeviceMetricsOverride');
    await sleep(SETTLE_MS);
  }
  const after = await inPage(measure);
  check(
    Math.abs(after.sidebar - before.sidebar) <= 2 && Math.abs(after.changes - before.changes) <= 2,
    `narrow window: widened again, the sidebars come back as they were (${JSON.stringify({ before, after })})`,
  );

  // The launch shows the shell without the task first, laid out as that set of
  // panels was saved: open, its app sidebar's mount is what the launch must
  // not take for the person's own opening.
  const withoutTask = await inPage(() =>
    JSON.parse(localStorage.getItem('react-resizable-panels:shell:sidebar:main')),
  );
  check(
    ((withoutTask?.sidebar ?? 0) / 100) * before.inner > RAIL_PX + 100,
    `narrow window: the shell without a task is saved with the app sidebar open, as the relaunch needs (${JSON.stringify(withoutTask)})`,
  );
  let relaunched;
  try {
    const folded = await emulate(500);
    // The gallery shows no shell, so nothing fits it as it widens.
    await navigate('/?gallery');
    await send('Emulation.clearDeviceMetricsOverride');
    await navigate('/');
    await until(() => !!document.getElementById('changes'));
    await sleep(SETTLE_MS);
    relaunched = { folded, wide: await inPage(measure) };
  } finally {
    await send('Emulation.clearDeviceMetricsOverride');
  }
  check(
    rail(relaunched.folded.sidebar) &&
      rail(relaunched.folded.changes) &&
      Math.abs(relaunched.wide.sidebar - before.sidebar) <= 2 &&
      Math.abs(relaunched.wide.changes - before.changes) <= 2,
    `narrow window: left narrow and relaunched wide, the sidebars come back as they were (${JSON.stringify({ before, ...relaunched })})`,
  );

  // Put on its rail by the person on the task, the shell without a task still
  // saved with it open: the launch leaves it where they put it.
  const toggleLeft = async () => {
    await inPage(() => window.__dashSmoke.layout.actions.toggleSidebar());
    await sleep(SETTLE_MS);
    return inPage(measure);
  };
  const shut = await toggleLeft();
  await navigate(null);
  await until(() => !!document.getElementById('changes'));
  await sleep(SETTLE_MS);
  const kept = await inPage(measure);
  const reopened = rail(kept.sidebar) ? await toggleLeft() : kept;
  check(
    rail(shut.sidebar) && rail(kept.sidebar) && Math.abs(reopened.sidebar - before.sidebar) <= 2,
    `narrow window: an app sidebar the person put on its rail stays there through a relaunch, and opens at its width (${JSON.stringify({ before, shut, kept, reopened })})`,
  );
}
