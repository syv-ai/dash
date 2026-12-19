// The task header's model label: on the fixture's first task, which the
// Claude Code stub signs in with an API key, it says "API" after the model;
// on the second, signed in to a subscription, the model alone. cdp.mjs calls
// this in the app; it leaves the second task selected.

import { select } from './nav.mjs';

/** The header's model label once `taskName` is the selected task, as shown, its spaces dropped. */
const modelLabel = ({ until }, taskName, expected) =>
  until(
    (name, want) => {
      const heading = document.querySelector('h1');
      if (heading?.innerText.trim() !== name) return null;
      const row = heading.closest('.titlebar-drag');
      // Each label's slot; the measuring copies sit under an aria-hidden sizer.
      const label = [...(row?.querySelectorAll('.titlebar-no-drag') ?? [])]
        .filter((slot) => !slot.closest('[aria-hidden=true]'))
        .map((slot) => slot.innerText.replace(/\s+/g, ''))
        .find((text) => /^(Opus|Sonnet)/.test(text));
      // Waited on until it is the one expected: the billing lands after the start.
      return label === want ? label : null;
    },
    taskName,
    expected,
  );

/** Each fixture task's model label, with and without the API suffix. */
export async function taskHeaderChecks(ctx) {
  await select(ctx, 't:t1');
  const api = await modelLabel(ctx, 'task 1', 'Opus·API');
  ctx.check(api, `task header: an API-key session's model label says "Opus · API" (${api})`);
  await select(ctx, 't:t2');
  const plain = await modelLabel(ctx, 'task 2', 'Sonnet');
  ctx.check(plain, `task header: a subscription session's model label says "Sonnet" (${plain})`);
}
