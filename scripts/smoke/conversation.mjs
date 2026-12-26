// A session's conversation beside its terminal: read from the transcript file,
// which the check writes as Claude Code would (the stub writes none). It opens at
// its end, follows what is added there, and an earlier stretch comes in above the
// lines being read without moving them. Leaves the setting off, as it was.

import { appendFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { select } from './nav.mjs';

const MESSAGES = 150;
/** Long enough that the whole file is more than Dash reads at once. */
const FILLER = 'lorem ipsum '.repeat(600);

const line = (value) => `${JSON.stringify(value)}\n`;
const message = (n) =>
  line({
    uuid: `u${n}`,
    parentUuid: n ? `u${n - 1}` : null,
    type: 'assistant',
    message: { id: `m${n}`, content: [{ type: 'text', text: `Message ${n}. ${FILLER}` }] },
  });
const toolCall = (after) => [
  line({
    uuid: 'call',
    parentUuid: after,
    type: 'assistant',
    message: {
      id: 'mcall',
      content: [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'npm test' } }],
    },
  }),
  line({
    uuid: 'result',
    parentUuid: 'call',
    type: 'user',
    message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'all pass' }] },
  }),
];

/** The conversation as shown: its text's ends, whether it stands at its end, and where a message is. */
const shown = ({ until }, wanted) =>
  until((want) => {
    const pane = document.querySelector('[aria-label=Conversation]');
    if (!pane?.innerText.includes(want)) return null;
    return { atEnd: pane.scrollHeight - pane.scrollTop - pane.clientHeight < 2 };
  }, wanted);

export async function conversationChecks(ctx, plan) {
  const { inPage, until, check } = ctx;
  if (!plan) {
    console.log('      (the conversation check needs --fresh: no fixture plan here)');
    return;
  }
  const [task] = plan.tasks;
  const slug = task.path.replace(/[^a-zA-Z0-9]/g, '-');
  const file = join(plan.claudeConfig, 'projects', slug, `${task.sessionId}.jsonl`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, Array.from({ length: MESSAGES }, (_, n) => message(n)).join(''));
  const show = (on) =>
    inPage((v) => window.__dashSmoke.useSettings.getState().setShowConversation(v), on);
  try {
    await select(ctx, `t:${task.id}`);
    await show(true);
    const last = `Message ${MESSAGES - 1}.`;
    const opened = await shown(ctx, last);
    if (!check(opened?.atEnd, `the conversation opens at its end (${JSON.stringify(opened)})`)) {
      return;
    }

    const [call, result] = toolCall(`u${MESSAGES - 1}`);
    appendFileSync(file, call + result);
    const followed = await until(() => {
      const pane = document.querySelector('[aria-label=Conversation]');
      const atEnd = pane.scrollHeight - pane.scrollTop - pane.clientHeight < 2;
      return pane.innerText.includes('npm test') && atEnd;
    });
    check(followed, 'it shows a call as the session writes it, and stays at its end');

    const kept = await inPage(async () => {
      const pane = document.querySelector('[aria-label=Conversation]');
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      // Not the very top, where the browser would treat it differently.
      pane.scrollTop = 5;
      await wait(100);
      const earlier = () =>
        [...pane.querySelectorAll('button')].find((b) => b.innerText === 'Show earlier messages');
      const row = earlier()?.nextElementSibling;
      if (!row) return null;
      const top = () => Math.round(row.getBoundingClientRect().top);
      const before = { top: top(), height: pane.scrollHeight };
      earlier().click();
      for (let i = 0; i < 50 && pane.scrollHeight === before.height; i++) await wait(100);
      await wait(300);
      return { grew: pane.scrollHeight > before.height, moved: top() - before.top };
    });
    check(
      kept?.grew && Math.abs(kept.moved) < 2,
      `an earlier stretch leaves the lines being read in place (${JSON.stringify(kept)})`,
    );
  } finally {
    await show(false);
    rmSync(file);
  }
  const off = await until(
    () =>
      !document.querySelector('[aria-label=Conversation]') && !!document.querySelector('.xterm'),
  );
  check(off, 'with the setting off the terminal has the pane to itself');
}
