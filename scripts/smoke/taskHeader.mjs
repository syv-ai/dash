// The task header's model label: on the fixture's first task, which the
// Claude Code stub signs in with an API key, it says "API" after the model;
// on the second, signed in to a subscription, the model alone. Which model
// is left to the groups before (Option picker switches the first task's). While
// the selected task's session has a remote-control link, the header shows its
// mark. Restart session is in the header's More menu and the task row's
// right-click menu, and mid-turn asks first. cdp.mjs calls this in the app;
// it leaves the second task selected.

import { select } from './nav.mjs';

/** The header's model label once `taskName` is the selected task, as shown, its spaces dropped, once it does or doesn't end in "·API" as `api` says. */
const modelLabel = ({ until }, taskName, api) =>
  until(
    (name, wantApi) => {
      const heading = document.querySelector('h1');
      if (heading?.innerText.trim() !== name) return null;
      const row = heading.closest('.titlebar-drag');
      // Each label's slot; the measuring copies sit under an aria-hidden sizer.
      const label = [...(row?.querySelectorAll('.titlebar-no-drag') ?? [])]
        .filter((slot) => !slot.closest('[aria-hidden=true]'))
        .map((slot) => slot.innerText.replace(/\s+/g, ''))
        .find((text) => /^(Opus|Sonnet)/.test(text));
      // Waited on until it is the one expected: the billing lands after the start.
      return label && label.endsWith('·API') === wantApi ? label : null;
    },
    taskName,
    api,
  );

/** Whether the selected task's header shows the remote-control mark, once it does as `want` says. */
const remoteMark = ({ until }, want) =>
  until((wanted) => {
    const row = document.querySelector('h1')?.closest('.titlebar-drag');
    const shown = !!row?.querySelector('[aria-label="Remote control on"]');
    return shown === wanted ? { shown } : null;
  }, want);

/** What the header and its More menu offer for remote control that is wanted but not connected. */
async function wantedMenu({ inPage }) {
  const found = await inPage(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const header = document.querySelector('h1')?.closest('.titlebar-drag');
    const o = { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse', isPrimary: true };
    header
      ?.querySelector('button[aria-label="More"]')
      ?.dispatchEvent(new PointerEvent('pointerdown', { ...o, buttons: 1 }));
    await wait(400);
    const items = [...document.querySelectorAll('[role=menuitem]')].map((i) => i.innerText);
    return {
      mark: !!header?.querySelector('[aria-label="Remote control not connected"]'),
      notConnected: items.some((t) => /^Remote control\s+Not connected$/.test(t.trim())),
      turnOff: items.some((t) => t.trim() === 'Turn off remote control'),
    };
  });
  await inPage(async () => {
    document.activeElement?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    for (let i = 0; i < 20 && document.querySelector('[role=menu]'); i++) {
      await new Promise((r) => setTimeout(r, 100));
    }
  });
  return found;
}

/** The header's remote-control mark, its runtime state set the way main's event sets it. */
async function remoteControlChecks(ctx) {
  const setState = (state) =>
    ctx.inPage((state) => {
      const { selectActiveTask, useProjects, useRuntime } = window.__dashSmoke;
      const id = selectActiveTask(useProjects.getState()).id;
      useRuntime.setState((s) => {
        const next = { ...s.remoteControlStates };
        if (state) next[id] = state;
        else delete next[id];
        return { remoteControlStates: next };
      });
    }, state);
  ctx.check(await remoteMark(ctx, false), 'task header: no remote-control mark while it is off');
  await setState({ url: 'https://claude.ai/code/session_smoke' });
  ctx.check(await remoteMark(ctx, true), 'task header: a remote-control link shows its mark');
  await setState({ url: null });
  ctx.check(await remoteMark(ctx, false), 'task header: the mark goes when the link does');
  const menu = await wantedMenu(ctx);
  ctx.check(
    menu.mark && menu.notConnected && menu.turnOff,
    `task header: remote control wanted but not connected says so and can be turned off (${JSON.stringify(menu)})`,
  );
  await setState(null);
}

/** The selected task's Restart session, with its runtime state set to
 *  `state` the way main's event sets it, then put back: whether the header's
 *  More menu and its row's right-click menu offer it, and, picked from the
 *  header, whether it asks first. */
const restartItem = ({ inPage }, state) =>
  inPage(async (activity) => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const { selectActiveTask, useProjects, useRuntime } = window.__dashSmoke;
    const id = selectActiveTask(useProjects.getState()).id;
    const before = useRuntime.getState().taskActivity[id];
    const setActivity = (info) =>
      useRuntime.setState((s) => ({ taskActivity: { ...s.taskActivity, [id]: info } }));
    setActivity({ state: activity });
    const item = () =>
      [...document.querySelectorAll('[role=menuitem]')].find(
        (i) => i.innerText.trim() === 'Restart session',
      );
    const closeMenu = async () => {
      document.activeElement?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
      for (let i = 0; i < 20 && document.querySelector('[role=menu]'); i++) await wait(100);
    };
    const o = { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse', isPrimary: true };
    try {
      const row = document.querySelector(`[role=treeitem][data-key="t:${id}"]`);
      const b = row?.getBoundingClientRect();
      row?.dispatchEvent(
        new MouseEvent('contextmenu', {
          ...o,
          button: 2,
          clientX: b?.left + 4,
          clientY: b?.top + 4,
        }),
      );
      await wait(400);
      const inRowMenu = !!item();
      await closeMenu();

      const more = document
        .querySelector('h1')
        ?.closest('.titlebar-drag')
        ?.querySelector('button[aria-label="More"]');
      more?.dispatchEvent(new PointerEvent('pointerdown', { ...o, buttons: 1 }));
      await wait(400);
      const inHeader = !!item();
      item()?.click();
      await wait(400);
      const dialog = document.querySelector('[role=alertdialog]');
      const asked = !!dialog?.innerText.includes('Restart the session now?');
      [...(dialog?.querySelectorAll('button') ?? [])]
        .find((btn) => btn.innerText.trim() === 'Cancel')
        ?.click();
      for (let i = 0; i < 20 && document.querySelector('[role=alertdialog]'); i++) await wait(100);
      if (document.querySelector('[role=menu]')) await closeMenu();
      return { inRowMenu, inHeader, asked };
    } finally {
      setActivity(before);
    }
  }, state);

/** Restart session in the task's menus: asked first mid-turn, cancelled here. */
async function restartChecks(ctx) {
  const busy = await restartItem(ctx, 'busy');
  ctx.check(
    busy.inRowMenu && busy.inHeader,
    `task header: Restart session is in the task row's and the header's menus (${JSON.stringify(busy)})`,
  );
  ctx.check(busy.asked, 'task header: Restart session mid-turn asks first');
}

/** Each fixture task's model label, with and without the API suffix, and the remote-control mark. */
export async function taskHeaderChecks(ctx) {
  await select(ctx, 't:t1');
  const api = await modelLabel(ctx, 'task 1', true);
  ctx.check(api, `task header: an API-key session's model label ends in "· API" (${api})`);
  await select(ctx, 't:t2');
  const plain = await modelLabel(ctx, 'task 2', false);
  ctx.check(
    plain,
    `task header: a subscription session's model label is the model alone (${plain})`,
  );
  await remoteControlChecks(ctx);
  await restartChecks(ctx);
}
