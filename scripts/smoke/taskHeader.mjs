// The task header's model label: on the fixture's first task, which the
// Claude Code stub signs in with an API key, it says "API" after the model;
// on the second, signed in to a subscription, the model alone. Which model
// is left to the groups before (Option picker switches the first task's). While
// the selected task's session has a remote-control link, the header shows its
// mark. cdp.mjs calls this in the app; it leaves the second task selected.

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

/** The header's remote-control mark, its runtime state set the way main's event sets it. */
async function remoteControlChecks(ctx) {
  const setState = (on) =>
    ctx.inPage((link) => {
      const { selectActiveTask, useProjects, useRuntime } = window.__dashSmoke;
      const id = selectActiveTask(useProjects.getState()).id;
      useRuntime.setState((s) => {
        const next = { ...s.remoteControlStates };
        if (link) next[id] = { url: link, active: true };
        else delete next[id];
        return { remoteControlStates: next };
      });
    }, on && 'https://claude.ai/code/session_smoke');
  ctx.check(await remoteMark(ctx, false), 'task header: no remote-control mark while it is off');
  await setState(true);
  ctx.check(await remoteMark(ctx, true), 'task header: a remote-control link shows its mark');
  await setState(false);
  ctx.check(await remoteMark(ctx, false), 'task header: the mark goes when the link does');
}

/** Each fixture task's model label, with and without the API suffix, and the remote-control mark. */
export async function taskHeaderChecks(ctx) {
  await select(ctx, 't:t1');
  // An editor left open by a group before narrows the header until its labels fold away.
  await ctx.inPage(async () => {
    document.querySelector('[aria-label="Close editor"]')?.click();
    await new Promise((r) => setTimeout(r, 600));
  });
  const api = await modelLabel(ctx, 'task 1', true);
  ctx.check(api, `task header: an API-key session's model label ends in "· API" (${api})`);
  await select(ctx, 't:t2');
  const plain = await modelLabel(ctx, 'task 2', false);
  ctx.check(
    plain,
    `task header: a subscription session's model label is the model alone (${plain})`,
  );
  await remoteControlChecks(ctx);
}
