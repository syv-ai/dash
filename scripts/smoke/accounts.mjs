// Claude accounts in Settings, on the stub's stand-in for a second config
// folder: one is added on a folder of the fixture's, signed in to by Claude
// Code's own `auth login` in the dialog's terminal, and renamed. The caller
// takes it out again. cdp.mjs calls this with --fresh, which knows the
// fixture's plan.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { STUB_SECOND_LOGIN } from '../instance/fixture.mjs';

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

const openClaudeSettings = ({ inPage }) =>
  inPage(() => window.__dashSmoke.useUi.getState().openSettings('claude-code'));

const listed = ({ inPage }) =>
  inPage(async () => (await window.electronAPI.invoke('accounts:list')).data);

/** Add the account through Settings; returns it, or null when a step failed. */
async function addAccount(ctx, folder) {
  const { check, inPage } = ctx;
  await openClaudeSettings(ctx);
  check(await dialogSays(ctx, 'smoke@example.com'), 'accounts: Settings says who is signed in');
  await press(ctx, 'Add account');
  await dialogSays(ctx, 'Add a Claude account');
  await fill(ctx, 'Name', 'Smoke');
  await fill(ctx, 'Folder', folder);
  await press(ctx, 'Add and sign in');
  if (!check(await dialogSays(ctx, 'Sign in to Smoke'), 'accounts: one added goes on to sign in')) {
    return null;
  }
  const account = (await listed(ctx)).find((a) => a.name === 'Smoke');
  check(existsSync(folder), 'accounts: its folder is made');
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
  await press(ctx, 'Rename Smoke');
  await dialogSays(ctx, 'Rename the account');
  await fill(ctx, 'Name', 'Work');
  await press(ctx, 'Rename');
  check(await dialogSays(ctx, `Signed in as ${STUB_SECOND_LOGIN}`), 'accounts: it is renamed');
  await closeDialogs(ctx);
  return account;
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

  await openClaudeSettings(ctx);
  await press(ctx, 'Remove Work');
  await until(() => !!document.querySelector('[role=alertdialog]'));
  await press(ctx, 'Remove account');
  const isGone = await until(
    async () => (await window.electronAPI.invoke('accounts:list')).data.length === 1,
  );
  check(isGone && existsSync(folder), 'accounts: a removed one leaves its folder on disk');
  await closeDialogs(ctx);
  logChecks(check, plan);
}
