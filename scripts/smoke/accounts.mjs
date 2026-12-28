// Claude accounts in Settings, on the stub's stand-in for a second config
// folder: one is added on a folder of the fixture's, the first one named with
// it, signed in to by Claude Code's own `auth login` in the dialog's terminal,
// and renamed; its card says who it is and what is on it. Then two tasks run
// side by side, one on each: New task lists each account once and keeps its
// height, the second account's asks for trust in its own folder, each job is in
// its account's folder alone, and a conversation stays. Each reports limits,
// made up here: Settings › Usage lists both accounts', the circles are those of
// the task in view, and a press on one opens that list. A task's menu moves the
// one nobody wrote to, and offers the other a move too. The circles show every
// account when asked to, four of them in the narrowest sidebar too, and a
// project takes an account of its own and gives it back. The task nobody wrote
// to runs on as its project's account changes, and that of the main task it is
// put under, whose own conversation stays: Details and the circles say so,
// Switch account brings Details' account into sight, and the restart is on the
// new account. Shown as conversations, each is given Dash's mod by its own
// account's policy. Then the main task's conversation is moved to the first
// account, picked in its menu, once the person agrees, and goes on there, still
// shown as one. The tasks are deleted, and the account, refused while a task was
// on it, is removed. cdp.mjs calls this with --fresh, which knows the fixture's
// plan.

import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { CONVERSATION_FLAG, STUB_JOBS_DIR, STUB_SECOND_LOGIN } from '../instance/fixture.mjs';
import { select } from './nav.mjs';
import { cancelDialog, deleteFromMenu, openNewTask, startedSession, taskRow } from './newTask.mjs';

const OWN_TASK = 'smoke on default';
const WORK_TASK = 'smoke on work';

/** Set a dialog's text field as typing would. */
const fill = ({ inPage }, label, value) =>
  inPage(
    (name, text) => {
      const dialog = [...document.querySelectorAll('[role=dialog]')].at(-1);
      const field = [...(dialog?.querySelectorAll('label') ?? [])].find(
        (l) => l.textContent.trim() === name,
      );
      const input = field && document.getElementById(field.htmlFor);
      if (!input) return false;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, text);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    },
    label,
    value,
  );

/** Press a button of the top dialog by its text or its name. */
const press = ({ until }, name) =>
  until((wanted) => {
    const dialog = [...document.querySelectorAll('[role=dialog], [role=alertdialog]')].at(-1);
    const button = [...(dialog?.querySelectorAll('button') ?? [])].find(
      (b) => b.textContent.trim() === wanted || b.getAttribute('aria-label') === wanted,
    );
    if (!button || button.disabled) return false;
    button.click();
    return true;
  }, name);

const dialogSays = ({ until }, text) =>
  until(
    (wanted) => [...document.querySelectorAll('[role=dialog]')].at(-1)?.innerText.includes(wanted),
    text,
  );

const closeDialogs = async ({ inPage, until }) => {
  await inPage(() =>
    [...document.querySelectorAll('[role=dialog]')]
      .at(-1)
      ?.querySelector('[aria-label=Close]')
      ?.click(),
  );
  return until(() => !document.querySelector('[role=dialog]'));
};

const openAccounts = ({ inPage }) =>
  inPage(() => window.__dashSmoke.useUi.getState().openSettings('accounts'));

/** Pick `item` in the menu of the account `name` on the Accounts page. */
const fromMenu = ({ inPage }, name, item) =>
  inPage(
    async (account, wanted) => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const trigger = document.querySelector(`[aria-label="More for ${account}"]`);
      trigger?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      for (let i = 0; trigger && i < 20; i++) {
        await wait(100);
        const row = [...document.querySelectorAll('[role=menuitem]')].find(
          (r) => r.textContent.trim() === wanted,
        );
        if (!row) continue;
        row.click();
        return true;
      }
      return false;
    },
    name,
    item,
  );

/** Whether the account's card on that page says `text`, once it does. */
const cardSays = ({ until }, name, text) =>
  until(
    (account, wanted) =>
      document.querySelector(`article[aria-label="${account}"]`)?.innerText.includes(wanted),
    name,
    text,
  );

const listed = ({ inPage }) =>
  inPage(async () => (await window.electronAPI.invoke('accounts:list')).data);

/** Add the account through Settings; returns it, or null when a step failed. */
async function addAccount(ctx, folder) {
  const { check, inPage } = ctx;
  await openAccounts(ctx);
  check(
    (await dialogSays(ctx, 'smoke@example.com')) && (await dialogSays(ctx, 'Main account')),
    'accounts: Settings says who is signed in, the first account under no name of a rule',
  );
  await press(ctx, 'Add account');
  await dialogSays(ctx, 'Add a Claude account');
  await fill(ctx, 'Name', 'Smoke');
  await fill(ctx, 'Name the one you have now', 'Personal');
  await fill(ctx, 'Folder path', folder);
  await press(ctx, 'Add and sign in');
  if (!check(await dialogSays(ctx, 'Sign in to Smoke'), 'accounts: one added goes on to sign in')) {
    return null;
  }
  const names = await listed(ctx);
  const account = names.find((a) => a.name === 'Smoke');
  check(
    existsSync(folder) && names[0].name === 'Personal',
    `accounts: its folder is made, and the first one is named with it (${names[0].name})`,
  );
  // The code Claude Code asks for, typed in the dialog's terminal.
  await inPage(async (id) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    window.electronAPI.send('pty:input', { id: `signIn:${id}`, data: 'smoke-code\r' });
  }, account.id);
  check(
    await dialogSays(ctx, `Signed in as ${STUB_SECOND_LOGIN}`),
    'accounts: the sign-in runs in that folder, and Settings says as whom',
  );
  await press(ctx, 'Done');
  await fromMenu(ctx, 'Smoke', 'Rename…');
  await dialogSays(ctx, 'Rename the account');
  await fill(ctx, 'Name', 'Work');
  await press(ctx, 'Rename');
  await ctx.until(() => document.querySelectorAll('[role=dialog]').length === 1);
  check(
    (await cardSays(ctx, 'Work', STUB_SECOND_LOGIN)) && (await cardSays(ctx, 'Work', '0 tasks')),
    'accounts: it is renamed, with who is signed in and what is on it',
  );
  await closeDialogs(ctx);
  return account;
}

/** New task's account cards, once they are there: what each says, the chosen one, the button, the dialog's heights since it opened. */
const accountCards = ({ until }) =>
  until(() => {
    const dialog = document.querySelector('[role=dialog]');
    const cards = [...(dialog?.querySelectorAll('[role=radio]') ?? [])];
    if (cards.length === 0) return null;
    return {
      names: cards.map((c) => c.innerText.split('\n')[0]),
      chosen: cards.find((c) => c.getAttribute('aria-checked') === 'true')?.innerText.split('\n'),
      submit: dialog.querySelector('button[type=submit]').innerText.trim(),
    };
  });

/** Note each height New task has from the frame it opens in. */
const watchHeight = ({ inPage }) =>
  inPage(() => {
    const heights = (window.__newTaskHeights = []);
    const look = () => {
      const height = document.querySelector('[role=dialog]')?.offsetHeight;
      if (height && heights.at(-1) !== height) heights.push(height);
      if (window.__newTaskHeights === heights) requestAnimationFrame(look);
    };
    look();
  });

/** The heights noted; the watch ends. */
const heightsSeen = ({ inPage }) =>
  inPage(async () => {
    // What is read late (branches, agents, the permission modes) is in by then.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const heights = window.__newTaskHeights;
    window.__newTaskHeights = null;
    return heights;
  });

/** What the dialog's picker named `label` shows, once it is there: Details behind it has one too. */
const picked = ({ until }, label) =>
  until(
    (name) =>
      [
        ...(document.querySelector('[role=dialog]')?.querySelectorAll('[role=combobox]') ?? []),
      ].find((c) => {
        const by =
          c.getAttribute('aria-label') ??
          document.querySelector(`label[for="${c.id}"]`)?.textContent;
        return by?.trim() === name && c.getBoundingClientRect().width > 0;
      })?.textContent,
    label,
  );

/** Create a task in p1, on `account` or on what it inherits, and open it. */
const createTask = ({ inPage }, name, account) =>
  inPage(
    (taskName, accountId) =>
      window.__dashSmoke.useProjects.getState().createTask(
        {
          kind: 'worktree-new-branch',
          projectId: 'p1',
          name: taskName,
          baseRef: 'main',
          pushRemote: false,
          permissionMode: 'default',
          model: 'default',
          account: accountId ?? undefined,
        },
        'p1',
      ),
    name,
    account,
  );

/** Answer the trust prompt in task `id`'s terminal once it shows; false when none does. */
const answerTrust = ({ until }, id) =>
  until((taskId) => {
    const buffer = window.__dashSmoke.sessionRegistry.get(taskId)?.terminal?.buffer.active;
    for (let i = 0; i < (buffer?.length ?? 0); i++) {
      if (!buffer.getLine(i)?.translateToString(true).includes('Press Enter to trust it.'))
        continue;
      window.electronAPI.send('pty:input', { id: taskId, data: '\r' });
      return true;
    }
    return false;
  }, id);

/** Two tasks of one project side by side, one on each account. */
async function sideBySideChecks(ctx, plan, account) {
  const { check, inPage } = ctx;
  await watchHeight(ctx);
  await openNewTask(ctx);
  const offered = await accountCards(ctx);
  const heights = await heightsSeen(ctx);
  check(
    JSON.stringify(offered?.names) === '["Personal","Work"]' &&
      offered.chosen?.[0] === 'Personal' &&
      offered.chosen[1] === 'Where new tasks start' &&
      offered.submit === 'Create task on Personal',
    `accounts: New task lists each account once, on what it inherits (${JSON.stringify(offered)})`,
  );
  check(heights.length === 1, `accounts: New task opens at its height and keeps it (${heights})`);
  await inPage(() =>
    [...document.querySelectorAll('[role=dialog] [role=radio]')]
      .find((c) => c.innerText.startsWith('Work'))
      ?.click(),
  );
  const chosen = await ctx.until(() => {
    const submit = document.querySelector('[role=dialog] button[type=submit]')?.innerText.trim();
    return submit === 'Create task on Work' && submit;
  });
  check(chosen, 'accounts: a card pressed is the account New task creates on');
  await cancelDialog(ctx);

  await createTask(ctx, OWN_TASK, null);
  const own = await taskRow(ctx, OWN_TASK);
  const ownSession = own && (await startedSession(ctx, own.id));
  await createTask(ctx, WORK_TASK, account.id);
  const work = await taskRow(ctx, WORK_TASK);
  check(
    work && (await answerTrust(ctx, work.id)),
    "accounts: a trusted project asks for trust in the second account's folder",
  );
  const workSession = work && (await startedSession(ctx, work.id));
  const ownJobs = join(dirname(plan.claudeBin), STUB_JOBS_DIR);
  const workJobs = join(account.configDir, 'stub-jobs');
  const where = [ownSession?.job, workSession?.job].map((job) =>
    [ownJobs, workJobs].map((dir) => !!job && existsSync(join(dir, `${job}.json`))),
  );
  check(
    JSON.stringify(where) === '[[true,false],[false,true]]',
    `accounts: two tasks run side by side, each job in its own account's folder alone (${JSON.stringify(where)})`,
  );
  if (!own || !work) return;

  // Claude Code writes the transcript with the first message, which the stub doesn't take.
  const { sessionId, path } = await inPage(
    (id) =>
      Object.values(window.__dashSmoke.useProjects.getState().tasksByProject)
        .flat()
        .find((t) => t.id === id),
    work.id,
  );
  const folder = join(account.configDir, 'projects', path.replace(/[^a-zA-Z0-9]/g, '-'));
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, `${sessionId}.jsonl`), '{}\n');
  const refused = await inPage(
    async (taskId, id) => {
      const ask = (channel, input) => window.electronAPI.invoke(channel, input);
      const scope = { scope: 'task', id: taskId };
      return [
        await ask('levels:set', { key: 'account', scope, value: 'default' }),
        await ask('accounts:remove', { id }),
      ].map((r) => r.error);
    },
    work.id,
    account.id,
  );
  check(
    refused[0]?.includes('has a conversation on Work') && refused[1]?.includes('still in use'),
    `accounts: no change of a level moves a conversation, and its account stays in Dash (${JSON.stringify(refused)})`,
  );
}

/** A task's status line with these limits (used %), as its session's hook posts it. */
async function reportLimits(plan, taskId, { five, week }) {
  const port = readFileSync(join(plan.userData, 'hook-port'), 'utf8').trim();
  const window = (used_percentage, hours) => ({
    used_percentage,
    resets_at: Math.floor(Date.now() / 1000) + hours * 3600,
  });
  const { ok } = await fetch(`http://127.0.0.1:${port}/hook/context?ptyId=${taskId}`, {
    method: 'POST',
    body: JSON.stringify({
      session_id: `limits-${taskId}`,
      context_window: { context_window_size: 200_000, current_usage: null },
      rate_limits: {
        ...(five === undefined ? {} : { five_hour: window(five, 3) }),
        ...(week === undefined ? {} : { seven_day: window(week, 80) }),
      },
    }),
  });
  return ok;
}

/** The task sidebar's or its rail's limit buttons, once they are `wanted`; else what they are. */
const circles = async ({ inPage, until }, wanted) => {
  const names = () =>
    [...document.querySelectorAll('button[aria-label$="show Settings › Usage"]')]
      .filter(
        (b) => b.getBoundingClientRect().width > 0 && !b.closest('[inert], [aria-hidden=true]'),
      )
      .map((b) => b.getAttribute('aria-label').split(':')[0]);
  const read = `(${names})()`;
  await until((source, text) => JSON.stringify((0, eval)(source)) === text, read, wanted);
  return JSON.stringify(await inPage((source) => (0, eval)(source), read));
};

/** The limits table of the dialog on top, a row's cells each; null without one. */
const limitsTable = ({ inPage }) =>
  inPage(() => {
    const table = [...document.querySelectorAll('[role=dialog]')].at(-1)?.querySelector('table');
    return table && [...table.rows].map((row) => [...row.cells].map((cell) => cell.innerText));
  });

/** Each account's circles, by what `limitChecks` reports. */
const OWN = JSON.stringify(['Weekly limit used, 21%']);
const WORK = JSON.stringify(['5-hour limit used, 34%', 'Weekly limit used, 71%']);

/** Two accounts' limits: the circles by the task in view, the press, the table. */
async function limitChecks(ctx, plan) {
  const { check, inPage, until } = ctx;
  const own = await taskRow(ctx, OWN_TASK);
  const work = await taskRow(ctx, WORK_TASK);
  if (!own || !work) return;
  const reported = [
    // As a process does before its first reply: what comes next is known to be new.
    await reportLimits(plan, work.id, {}),
    await reportLimits(plan, own.id, {}),
    await reportLimits(plan, work.id, { five: 34, week: 71 }),
    await reportLimits(plan, own.id, { week: 21 }),
  ];
  check(!reported.includes(false), 'accounts: a task of each reports its limits');

  await select(ctx, `t:${own.id}`);
  const onOwn = await circles(ctx, OWN);
  await select(ctx, `t:${work.id}`);
  const onWork = await circles(ctx, WORK);
  check(
    onOwn === OWN && onWork === WORK,
    `accounts: the limits' circles are those of the task in view's account (${onOwn}, ${onWork})`,
  );

  const pressCircle = () =>
    inPage(() =>
      [...document.querySelectorAll('button[aria-label$="show Settings › Usage"]')]
        .find(
          (b) => b.getBoundingClientRect().width > 0 && !b.closest('[inert], [aria-hidden=true]'),
        )
        ?.click(),
    );
  await pressCircle();
  await until(() => !!document.querySelector('[role=dialog] table'));
  const rows = (await limitsTable(ctx))?.map((cells) => cells.join(' ').replace(/\s+/g, ' '));
  check(
    rows?.length === 3 &&
      rows[0] === 'Account 5-hour Weekly Read' &&
      /^Personal — 21% resets in 3d \S+ just now$/.test(rows[1]) &&
      /^Work Current task 34% resets in \S+( \S+)? 71% resets in 3d \S+ just now$/.test(rows[2]),
    `accounts: a press on one opens every account's limits, a row each (${JSON.stringify(rows)})`,
  );
  await closeDialogs(ctx);

  await inPage(() => window.__dashSmoke.runCommand('task.toggleSidebar'));
  const railed = await until(
    () => document.getElementById('changes')?.getBoundingClientRect().width < 60,
  );
  const onRail = await circles(ctx, WORK);
  await pressCircle();
  const opened = await until(() => !!document.querySelector('[role=dialog] table'));
  check(
    railed && onRail === WORK && opened,
    `accounts: the task rail's are the same, and open it too (${onRail})`,
  );
  await closeDialogs(ctx);
  await inPage(() => window.__dashSmoke.runCommand('task.toggleSidebar'));
  await until(() => document.getElementById('changes')?.getBoundingClientRect().width > 100);
}

const EVERY = JSON.stringify(['Personal, weekly limit used, 21%', 'Work, weekly limit used, 71%']);

/** Every account's circles: the same in the same order whichever task is in view, on the rail too, and four fit. */
async function everyAccountChecks(ctx, plan) {
  const { check, inPage, until } = ctx;
  const own = await taskRow(ctx, OWN_TASK);
  const work = await taskRow(ctx, WORK_TASK);
  if (!own || !work) return;
  await openAccounts(ctx);
  await until(() => {
    const segment = [...document.querySelectorAll('[role=dialog] [role=radio]')].find(
      (r) => r.textContent.trim() === 'Every account',
    );
    segment?.click();
    return !!segment;
  });
  await closeDialogs(ctx);
  /** The account whose circle stands out, once it is `name`. */
  const standsOut = (name) =>
    until(
      (wanted) =>
        [...document.querySelectorAll('button [aria-current=true]')].some(
          (l) => l.textContent === wanted && l.getBoundingClientRect().width > 0,
        ),
      name,
    );
  const seen = [];
  for (const [task, name] of [
    [own, 'Personal'],
    [work, 'Work'],
  ]) {
    await select(ctx, `t:${task.id}`);
    seen.push(await circles(ctx, EVERY), !!(await standsOut(name)));
  }
  check(
    JSON.stringify(seen) === JSON.stringify([EVERY, true, EVERY, true]),
    `accounts: every account has a circle, in one order, the task's own standing out (${JSON.stringify(seen)})`,
  );

  // Four in all, one with a name as long as they get, and no figures yet.
  const added = await inPage(
    async (folders) => {
      const made = [];
      for (const [name, folder] of folders) {
        const { data } = await window.electronAPI.invoke('accounts:add', { name, folder });
        made.push(data?.id);
      }
      return made;
    },
    ['Northwind Traders International Ltd.', 'Lab'].map((name, i) => [
      name,
      join(dirname(plan.claudeConfig), `claude-extra-${i}`),
    ]),
  );
  const isInside = () =>
    until(() => {
      const buttons = [
        ...document.querySelectorAll('#changes button[aria-label$="show Settings › Usage"]'),
      ].filter(
        (b) => b.getBoundingClientRect().width > 0 && !b.closest('[inert], [aria-hidden=true]'),
      );
      if (buttons.length !== 4) return false;
      const { left, right } = document.getElementById('changes').getBoundingClientRect();
      const boxes = buttons.flatMap((b) => [b, ...b.querySelectorAll('span, [role=meter]')]);
      return boxes.every((el) => {
        const box = el.getBoundingClientRect();
        return box.left >= left - 0.5 && box.right <= right + 0.5;
      });
    });
  const inSidebar = await isInside();
  await inPage(() => window.__dashSmoke.runCommand('task.toggleSidebar'));
  await until(() => document.getElementById('changes')?.getBoundingClientRect().width < 60);
  const onRail = await isInside();
  await inPage(() => window.__dashSmoke.runCommand('task.toggleSidebar'));
  await until(() => document.getElementById('changes')?.getBoundingClientRect().width > 100);
  check(
    !!inSidebar && !!onRail,
    `accounts: four accounts' circles stay inside the sidebar and its rail (${JSON.stringify([!!inSidebar, !!onRail])})`,
  );
  await inPage(async (ids) => {
    for (const id of ids) await window.electronAPI.invoke('accounts:remove', { id });
    window.__dashSmoke.useSettings.getState().setLimitCircles('task');
  }, added);
}

/** A project given an account of its own in Settings, and back to the app's. */
async function projectChecks(ctx, account) {
  const { check, inPage, until } = ctx;
  await openAccounts(ctx);
  const project = await inPage(
    () => window.__dashSmoke.useProjects.getState().projects.find((p) => p.id === 'p1').name,
  );
  const label = `Account for ${project}`;
  const own = () =>
    inPage(
      async () =>
        (
          await window.electronAPI.invoke('levels:get', {
            key: 'account',
            place: { scope: 'project', id: 'p1' },
          })
        ).data.own,
    );
  const inherited = await picked(ctx, label);
  await inPage((name) => {
    document
      .querySelector(`[role=combobox][aria-label="${name}"]`)
      ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  }, label);
  await until(() => {
    const option = [...document.querySelectorAll('[role=option]')].find(
      (o) => o.textContent.trim() === 'Work',
    );
    option?.click();
    return !!option;
  });
  const reset = await until(
    (name) => !!document.querySelector(`[aria-label="Reset ${name}"]`),
    label,
  );
  const chosen = await own();
  await press(ctx, `Reset ${label}`);
  await until((name) => !document.querySelector(`[aria-label="Reset ${name}"]`), label);
  const after = await own();
  check(
    inherited === 'Personal' && reset && chosen === account.id && after === null,
    `accounts: a project takes an account of its own, and Reset gives it back (${JSON.stringify([inherited, chosen, after])})`,
  );
  await closeDialogs(ctx);
}

/** The account task `id`'s session is on by the task list once its job is another than `before` and up, and whose folder has that job. */
async function movedJob(ctx, plan, account, id, before) {
  const task = await ctx.until(
    (taskId, old) => {
      const { useProjects, useRuntime } = window.__dashSmoke;
      const found = Object.values(useProjects.getState().tasksByProject)
        .flat()
        .find((t) => t.id === taskId);
      const isUp = useRuntime.getState().taskActivity[taskId]?.state === 'idle';
      return found?.jobId && found.jobId !== old && isUp
        ? { jobId: found.jobId, home: found.sessionHome }
        : null;
    },
    id,
    before,
  );
  const holds = (dir, job) => !!job && existsSync(join(dir, `${job}.json`));
  const dirs = [join(dirname(plan.claudeBin), STUB_JOBS_DIR), join(account.configDir, 'stub-jobs')];
  return {
    jobId: task?.jobId,
    on: task && (task.home === account.id ? 'Work' : 'Personal'),
    // The job it left is gone from both, the new one in its account's folder alone.
    jobs: dirs.map((dir) => [before, task?.jobId].map((job) => holds(dir, job))),
  };
}

const IN_WORK = '[[false,false],[false,true]]';
const IN_DEFAULT = '[[false,true],[false,false]]';

/** Open task `id`'s right-click menu. */
const openTaskMenu = ({ inPage }, id) =>
  inPage((taskId) => {
    const row = document.querySelector(`[role=treeitem][data-key="t:${taskId}"]`);
    const box = row.getBoundingClientRect();
    row.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        button: 2,
        clientX: box.left + 4,
        clientY: box.top + 4,
      }),
    );
  }, id);

/**
 * The open task menu's Account row and each account's in its submenu; with
 * `pick`, that account's row is pressed too, and undefined is one that never
 * could be. A pointer over the window or a late focus shuts a submenu, so it is
 * opened again when it has, and read and pressed in one go.
 */
const accountMenu = ({ until }, pick = null) =>
  until(async (wanted) => {
    const trigger = [...document.querySelectorAll('[role=menuitem]')].find((i) =>
      i.innerText.trim().startsWith('Account'),
    );
    if (!trigger) return null;
    const read = () => {
      const rows = [...document.querySelectorAll('[role=menuitemradio]')];
      return (
        rows.length > 0 && {
          rows,
          said: rows.map((r) => ({
            name: r.querySelector('span').innerText.trim(),
            chosen: r.getAttribute('aria-checked') === 'true',
            off: r.getAttribute('aria-disabled') === 'true',
          })),
        }
      );
    };
    if (!read()) {
      trigger.focus();
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
    const now = read();
    if (!now) return null;
    const row = wanted && now.rows.find((_, i) => now.said[i].name === wanted && !now.said[i].off);
    const menu = {
      on: trigger.innerText.replace(/\s+/g, ' ').trim(),
      rows: now.said,
    };
    if (!wanted) return menu;
    row?.click();
    return row && menu;
  }, pick);

const closeMenus = async ({ send, until }) => {
  for (const type of ['keyDown', 'keyUp', 'keyDown', 'keyUp']) {
    await send('Input.dispatchKeyEvent', {
      type,
      key: 'Escape',
      code: 'Escape',
      windowsVirtualKeyCode: 27,
    });
  }
  return until(() => !document.querySelector('[role=menu]'));
};

/** A task's menu moves one nobody wrote to, and lets one with a conversation pick any account. */
async function menuChecks(ctx, plan, account) {
  const { check, inPage } = ctx;
  const own = await taskRow(ctx, OWN_TASK);
  const work = await taskRow(ctx, WORK_TASK);
  if (!own || !work) return;
  await openTaskMenu(ctx, work.id);
  const held = await accountMenu(ctx);
  check(
    held?.on === 'Account Work' &&
      JSON.stringify(held.rows) ===
        JSON.stringify([
          { name: 'Personal', chosen: false, off: false },
          { name: 'Work', chosen: true, off: false },
        ]),
    `accounts: the menu of a task with a conversation offers every account (${JSON.stringify(held)})`,
  );
  await closeMenus(ctx);

  const jobId = await inPage(
    (id) =>
      Object.values(window.__dashSmoke.useProjects.getState().tasksByProject)
        .flat()
        .find((t) => t.id === id)?.jobId,
    own.id,
  );
  await openTaskMenu(ctx, own.id);
  const free = await accountMenu(ctx, 'Work');
  if (!check(free, 'accounts: the row Work of the menu is there and pressed')) {
    await closeMenus(ctx);
    return;
  }
  const moved = await movedJob(ctx, plan, account, own.id, jobId);
  // Main's words, where it refused.
  const said = await inPage(() =>
    [...document.querySelectorAll('[data-sonner-toast]')].map((t) => t.innerText),
  );
  check(
    free?.on === 'Account Personal' &&
      moved.on === 'Work' &&
      JSON.stringify(moved.jobs) === IN_WORK,
    `accounts: the menu moves one nobody wrote to (${JSON.stringify([free, moved, said])})`,
  );
  await openTaskMenu(ctx, own.id);
  const again = await accountMenu(ctx, 'Personal');
  check(again, 'accounts: the row Personal of the menu is there and pressed');
  const back = await movedJob(ctx, plan, account, own.id, moved.jobId);
  check(
    !!moved.jobId && back.on === 'Personal' && JSON.stringify(back.jobs) === IN_DEFAULT,
    `accounts: and back (${JSON.stringify(back)})`,
  );
  // What follows changes its project's, which one of its own would hide.
  await inPage(
    (id) =>
      window.electronAPI.invoke('levels:set', {
        key: 'account',
        scope: { scope: 'task', id },
        value: null,
      }),
    own.id,
  );
}

/** Scroll Details to its end and run "Switch account": whether the account's rows were out of sight, and are in it then. */
async function switchAccountInSight({ inPage, until }) {
  const seen = () => {
    const list = document.querySelector('[data-edges]');
    const row = [...(list?.querySelectorAll('dt') ?? [])].find((d) => d.innerText === 'Runs on');
    const at = row?.getBoundingClientRect();
    return (
      !!at &&
      at.height > 0 &&
      row.contains(document.elementFromPoint(at.left + 2, at.top + at.height / 2))
    );
  };
  const source = `(${seen})()`;
  await until((text) => (0, eval)(text), source);
  await inPage(() => {
    const list = document.querySelector('[data-edges]');
    list.scrollTop = list.scrollHeight;
  });
  const scrolled = await until((text) => !(0, eval)(text), source);
  await inPage(() => window.__dashSmoke.runCommand('task.switchAccount'));
  return { scrolled, seen: await until((text) => (0, eval)(text), source) };
}

/** A change above a task ends no session of it: its project's, then its main task's; the next start is where they say. */
async function changesAboveChecks(ctx, plan, account) {
  const { check, inPage, until } = ctx;
  const own = await taskRow(ctx, OWN_TASK);
  const main = await taskRow(ctx, WORK_TASK);
  if (!own || !main) return;
  const setProject = (value) =>
    inPage(
      async (accountId) =>
        (
          await window.electronAPI.invoke('levels:set', {
            key: 'account',
            scope: { scope: 'project', id: 'p1' },
            value: accountId,
          })
        ).success,
      value,
    );
  const jobOf = (id) =>
    inPage(
      (taskId) =>
        Object.values(window.__dashSmoke.useProjects.getState().tasksByProject)
          .flat()
          .find((t) => t.id === taskId)?.jobId,
      id,
    );
  const mainJob = await jobOf(main.id);
  const first = await jobOf(own.id);
  await setProject(account.id);
  const openDetails = async (id) => {
    await select(ctx, `t:${id}`);
    await inPage(() => {
      if (!document.querySelector('[aria-label="Hide details"]')) {
        document.querySelector('[aria-label="Details"]')?.click();
      }
    });
  };
  /** Whether Details says that the session runs on the account `name` for now. */
  const saysRunsOn = (name) =>
    until(
      (text) => [...document.querySelectorAll('p')].some((p) => p.textContent.trim() === text),
      `Its session runs on ${name} until it next starts.`,
    );
  const restart = () => inPage(() => window.__dashSmoke.runCommand('task.restartSession'));
  await openDetails(own.id);
  const saidDefault = await saysRunsOn('Personal');
  check(
    saidDefault && (await jobOf(own.id)) === first,
    `accounts: a change of the project's leaves a running session, and Details says where it is (${saidDefault})`,
  );
  const onRunning = await circles(ctx, OWN);
  await restart();
  const second = await movedJob(ctx, plan, account, own.id, first);
  check(
    second.on === 'Work' && JSON.stringify(second.jobs) === IN_WORK,
    `accounts: its restart starts on the project's (${JSON.stringify(second)})`,
  );
  const onRestarted = await circles(ctx, WORK);
  check(
    onRunning === OWN && onRestarted === WORK,
    `accounts: its circles are where it runs, then where it started again (${onRunning}, ${onRestarted})`,
  );
  await setProject(null);

  await inPage(
    (id, mainId) => {
      const s = window.__dashSmoke.useProjects.getState();
      const task = Object.values(s.tasksByProject)
        .flat()
        .find((t) => t.id === id);
      return s.moveTask(task, mainId);
    },
    own.id,
    main.id,
  );
  await openDetails(main.id);
  const inSight = await switchAccountInSight(ctx);
  check(
    inSight?.scrolled && inSight.seen,
    `accounts: Switch account brings the account into sight in a scrolled Details (${JSON.stringify(inSight)})`,
  );
  await until(() => {
    const found = document.querySelector('[role=combobox][aria-label="Account"]');
    found?.focus();
    found?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    return !!found;
  });
  const startsOn = await until(
    () =>
      document.activeElement?.getAttribute('role') === 'option' &&
      document.activeElement.textContent.trim(),
  );
  await closeMenus(ctx);
  const isShut = await until(() => !document.querySelector('[role=listbox]'));
  check(
    startsOn === 'Work' && isShut,
    `accounts: Details' picker, opened by key, starts on the account the conversation is on (${startsOn})`,
  );
  const picker = await until(() => {
    const found = document.querySelector('[role=combobox][aria-label="Tasks under it start on"]');
    if (!found) return null;
    const text = found.textContent;
    found.scrollIntoView({ block: 'center' });
    found.focus();
    found.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    return text;
  });
  await until(() => {
    const option = [...document.querySelectorAll('[role=option]')].find(
      (o) => o.textContent.trim() === 'Personal',
    );
    option?.click();
    return !!option;
  });
  await openDetails(own.id);
  const saidWork = await saysRunsOn('Work');
  check(
    picker === 'Work' && saidWork && (await jobOf(own.id)) === second.jobId,
    `accounts: a main task with a conversation sets the account of those under it, which run on (${JSON.stringify([picker, saidWork])})`,
  );
  await restart();
  const third = await movedJob(ctx, plan, account, own.id, second.jobId);
  check(
    third.on === 'Personal' &&
      JSON.stringify(third.jobs) === IN_DEFAULT &&
      (await jobOf(main.id)) === mainJob,
    `accounts: the restart of one under it starts there, and its own conversation stays (${JSON.stringify(third)})`,
  );
  await select(ctx, `t:${main.id}`);
  const onMain = await circles(ctx, WORK);
  check(
    onMain === WORK,
    `accounts: the main task's circles stay with its own conversation's account (${onMain})`,
  );
  await inPage(() => document.querySelector('[aria-label="Hide details"]')?.click());
}

/** Runs `checks` with sessions shown as conversations, and in their terminals again after. */
async function asConversations({ inPage }, plan, checks) {
  const show = (on) =>
    inPage((v) => window.__dashSmoke.useSettings.getState().setShowConversation(v), on);
  const flag = join(dirname(plan.claudeBin), CONVERSATION_FLAG);
  writeFileSync(flag, '');
  await show(true);
  try {
    await checks();
  } finally {
    await show(false);
    rmSync(flag);
  }
}

/** Shows a task as a conversation, attached: its session has started on the settings as they are now. */
async function openConversation(ctx, id) {
  await select(ctx, `t:${id}`);
  return ctx.within(15_000, () => !!document.querySelector('[data-pane=agent] textarea'));
}

/**
 * Shown as conversations, a session on the second account is given Dash's mod
 * while the first one's organization refuses it: each account's own policy decides.
 */
async function liveModChecks(ctx, plan) {
  const { check } = ctx;
  const policy = join(plan.claudeConfig, 'remote-settings.json');
  // Before any is shown as one: a session reads it as it starts.
  writeFileSync(policy, JSON.stringify({ disableSideloadFlags: true }));
  const given = [];
  try {
    await asConversations(ctx, plan, async () => {
      for (const name of [OWN_TASK, WORK_TASK]) {
        const { id } = await taskRow(ctx, name);
        await openConversation(ctx, id);
        const file = join(plan.userData, 'task-settings', `${id}.json`);
        const { axScreenReader, env } = JSON.parse(readFileSync(file, 'utf8'));
        given.push([axScreenReader, !!env.DASH_LIVE_TOKEN && !!env.CLAUDE_CODE_PLUGIN_DIRS]);
      }
    });
  } finally {
    rmSync(policy);
  }
  check(
    JSON.stringify(given) === '[[true,false],[true,true]]',
    `accounts: a conversation's session is given Dash's mod by its own account's policy (${JSON.stringify(given)})`,
  );
}

/** The person moves the main task's conversation to the first account: asked first, then all of it goes, and the pane with it. */
async function moveChecks(ctx, plan, account) {
  const { check, inPage, until, within } = ctx;
  const { id } = (await taskRow(ctx, WORK_TASK)) ?? {};
  if (!id) return;
  await openConversation(ctx, id);
  const { jobId, sessionId, path } = await inPage(
    (taskId) =>
      Object.values(window.__dashSmoke.useProjects.getState().tasksByProject)
        .flat()
        .find((t) => t.id === taskId),
    id,
  );
  const file = join('projects', path.replace(/[^a-zA-Z0-9]/g, '-'), `${sessionId}.jsonl`);
  const [from, to] = [account.configDir, plan.claudeConfig].map((dir) => join(dir, file));
  const said = readFileSync(from, 'utf8');
  /** Pick the first account in the task's menu: what is asked, and whether Cancel has the focus. */
  const ask = async () => {
    await openTaskMenu(ctx, id);
    if (!(await accountMenu(ctx, 'Personal'))) await closeMenus(ctx);
    return until(() => {
      const dialog = document.querySelector('[role=alertdialog]');
      const focused = document.activeElement?.textContent.trim();
      return dialog?.contains(document.activeElement) && { said: dialog.innerText, focused };
    });
  };
  const asked = await ask();
  check(
    asked?.said.includes('Move this conversation from Work to Personal?') &&
      asked.said.includes('admins may be able to read it') &&
      asked.focused === 'Cancel',
    `accounts: a move of a conversation, picked in the menu, asks first (${JSON.stringify(asked)})`,
  );
  await press(ctx, 'Cancel');
  await until(() => !document.querySelector('[role=alertdialog]'));
  check(
    existsSync(from) && !existsSync(to),
    'accounts: one the person says no to leaves the conversation where it is',
  );
  await ask();
  await press(ctx, 'Move');
  const moved = await movedJob(ctx, plan, account, id, jobId);
  const now = await inPage(
    (taskId) =>
      Object.values(window.__dashSmoke.useProjects.getState().tasksByProject)
        .flat()
        .find((t) => t.id === taskId)?.sessionId,
    id,
  );
  const files = [from, to].map((at) => existsSync(at));
  check(
    moved.on === 'Personal' &&
      JSON.stringify(moved.jobs) === IN_DEFAULT &&
      now === sessionId &&
      JSON.stringify(files) === '[false,true]' &&
      readFileSync(to, 'utf8') === said,
    `accounts: it goes on in the same session on the other account, and is on that one alone (${JSON.stringify([moved, files, now === sessionId])})`,
  );
  const words = 'Said after the move';
  const line = { uuid: 'moved', parentUuid: null, type: 'user', message: { content: words } };
  appendFileSync(to, `${JSON.stringify(line)}\n`);
  check(
    await within(
      15_000,
      (text) => {
        const pane = document.querySelector('[data-pane=agent]');
        return !!pane?.querySelector('textarea') && pane.innerText.includes(text);
      },
      words,
    ),
    'accounts: the conversation on screen goes on from the other account, its box and what is written there',
  );
  await openTaskMenu(ctx, id);
  const after = await accountMenu(ctx);
  check(
    after?.on === 'Account Personal',
    `accounts: the menu says it is on the other account then (${JSON.stringify(after)})`,
  );
  await closeMenus(ctx);
}

async function deleteTasks(ctx) {
  for (const name of [OWN_TASK, WORK_TASK]) {
    const row = await taskRow(ctx, name);
    const deleted = row && (await deleteFromMenu(ctx, row.id));
    ctx.check(deleted === 'deleted', `accounts: ${name} is deleted (${deleted})`);
  }
}

/** No account's email in what the instance printed; its log is beside the fixture's folder. */
function logChecks(check, plan) {
  const file = join(dirname(dirname(plan.userData)), 'electron.log');
  const log = existsSync(file) ? readFileSync(file, 'utf8') : null;
  check(
    log !== null && !log.includes('@example.com'),
    `accounts: no email reaches the log (${log === null ? 'no log to read' : `${log.length} characters read`})`,
  );
}

export async function accountChecks(ctx, plan) {
  const { check, until } = ctx;
  if (!plan) {
    console.log('      (the account checks need --fresh: no fixture plan here)');
    return;
  }
  const folder = join(dirname(plan.claudeConfig), 'claude-work');
  const account = await addAccount(ctx, folder);
  if (!account) return;
  const selectedBefore = await ctx.inPage(
    () => window.__dashSmoke.useProjects.getState().activeTaskId,
  );
  try {
    await sideBySideChecks(ctx, plan, account);
    await limitChecks(ctx, plan);
    await menuChecks(ctx, plan, account);
    await everyAccountChecks(ctx, plan);
    await projectChecks(ctx, account);
    await changesAboveChecks(ctx, plan, account);
    await liveModChecks(ctx, plan);
    await asConversations(ctx, plan, () => moveChecks(ctx, plan, account));
  } finally {
    await deleteTasks(ctx);
    if (selectedBefore) await select(ctx, `t:${selectedBefore}`);
  }

  await openAccounts(ctx);
  await fromMenu(ctx, 'Work', 'Remove…');
  await until(() => !!document.querySelector('[role=alertdialog]'));
  await press(ctx, 'Remove account');
  const isGone = await until(
    async () => (await window.electronAPI.invoke('accounts:list')).data.length === 1,
  );
  check(isGone && existsSync(folder), 'accounts: a removed one leaves its folder on disk');
  await closeDialogs(ctx);
  logChecks(check, plan);
}
