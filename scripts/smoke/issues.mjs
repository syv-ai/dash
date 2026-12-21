// The task sidebar's Issues view (features/issues) on the fixture's GitHub
// project, whose `gh` stub lists SMOKE_ISSUES once signed in
// (scripts/instance/fixture.mjs): its tab after Agent, the offer to sign gh
// in while it is signed out and its "Check again", which lists them once it
// is; the cards, one expanding to its body and comment; "Reference in
// prompt" typing `#3 ` into the task's session; and the Azure DevOps
// project's tab named "Work items". cdp.mjs calls this with its page helpers.

import { SMOKE_ISSUES } from '../instance/fixture.mjs';

const [FIRST] = SMOKE_ISSUES;
const COMMENT = FIRST.comments[0].body;

/** In the page: the helpers below run with. */
const HELPERS = `
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const tabs = () => [...(document.querySelector('[aria-label="Task sidebar view"]')?.querySelectorAll('[role=tab]') ?? [])];
  // A tab's label as shown, its count left out.
  const label = (t) => t.innerText.trim().replace(/\\s+\\d+$/, '');
  const tab = (name) => tabs().find((t) => label(t) === name);
  // A tab switches and a menu opens as the press goes down (tabs.mjs).
  const press = (el) => {
    const o = { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse', isPrimary: true };
    el.dispatchEvent(new PointerEvent('pointerdown', { ...o, buttons: 1 }));
    el.dispatchEvent(new MouseEvent('mousedown', { ...o, buttons: 1 }));
    el.dispatchEvent(new PointerEvent('pointerup', o));
    el.dispatchEvent(new MouseEvent('mouseup', o));
    el.dispatchEvent(new MouseEvent('click', o));
  };
  const cards = () => [...document.querySelectorAll('[data-pane=list] article')];
  const card = (title) => cards().find((c) => c.querySelector('h3')?.textContent === title);
`;

/** Select task `taskId` (its project unfolded) and its sidebar's tab `name`; the tab row's labels, once it shows. */
const openTab = (until, projectId, taskId, name) =>
  until(
    `async () => {
      ${HELPERS}
      // An open editor may have folded the app sidebar to its rail (nav.mjs).
      document.querySelector('[aria-label="Show sidebar"]')?.click();
      document.querySelector('[role=treeitem][data-key="p:${projectId}"] [aria-label=Expand]')?.click();
      await wait(300);
      document.querySelector('[role=treeitem][data-key="t:${taskId}"]')?.click();
      await wait(300);
      const t = tab(${JSON.stringify(name)});
      if (!t) return null;
      if (t.getAttribute('aria-selected') !== 'true') press(t);
      await wait(300);
      return t.getAttribute('aria-selected') === 'true' && tabs().map(label);
    }`,
  );

export async function issuesChecks({ inPage, until, check, signIn }) {
  const shown = await openTab(until, 'p2', 't2', 'Issues');
  check(
    shown && shown.slice(0, 4).join() === 'Files,History,Agent,Issues',
    `issues: the GitHub task's sidebar has an Issues tab after Agent (${JSON.stringify(shown)})`,
  );
  if (!shown) return;

  // gh is signed out on a fresh run until a check signs it in (connectForge.mjs runs before).
  const offer = await inPage(
    `async () => {
      ${HELPERS}
      await wait(1500);
      return document.querySelector('[data-pane=list] code')?.textContent ?? null;
    }`,
  );
  if (offer) {
    check(offer === 'gh auth login', `issues: signed out, it offers \`gh auth login\` (${offer})`);
    if (!signIn) {
      console.log('skip  issues: listing them needs --fresh (its gh stub signs in)');
      return;
    }
    signIn();
    await inPage(
      `() => [...document.querySelectorAll('[data-pane=list] button')].find((b) => b.textContent === 'Check again')?.click()`,
    );
  }
  const listed = await until(
    `() => {
      ${HELPERS}
      const titles = cards().map((c) => c.querySelector('h3')?.textContent);
      return titles.length >= 2 && titles;
    }`,
  );
  check(
    JSON.stringify(listed) === JSON.stringify(SMOKE_ISSUES.map((i) => i.title)),
    `issues: ${offer ? '"Check again", signed in, lists' : 'it lists'} the open issues as cards (${JSON.stringify(listed)})`,
  );
  if (!listed) return;

  const expanded = await until(
    `async () => {
      ${HELPERS}
      const row = card(${JSON.stringify(FIRST.title)})?.querySelector('button[data-stretched]');
      if (row?.getAttribute('aria-expanded') !== 'true') row?.click();
      await wait(200);
      const text = card(${JSON.stringify(FIRST.title)})?.innerText ?? '';
      return text.includes(${JSON.stringify(COMMENT)}) && {
        expanded: row.getAttribute('aria-expanded'),
        body: text.includes(${JSON.stringify(FIRST.body)}),
        comments: text.includes('Comments'),
      };
    }`,
  );
  check(
    expanded?.expanded === 'true' && expanded.body && expanded.comments,
    `issues: a press on #${FIRST.number} shows its body and comment in its card (${JSON.stringify(expanded)})`,
  );

  const typed = await inPage(
    `async () => {
      ${HELPERS}
      const { sessionRegistry } = window.__dashSmoke;
      const session = sessionRegistry.get('t2');
      if (!session) return { error: 'no session' };
      const sent = [];
      const write = session.writeInput.bind(session);
      session.writeInput = (t) => { sent.push(t); write(t); };
      try {
        press(card(${JSON.stringify(FIRST.title)}).querySelector('button[aria-label="More"]'));
        await wait(400);
        const item = [...document.querySelectorAll('[role=menuitem]')].find((m) => m.textContent === 'Reference in prompt');
        if (!item) return { error: 'no menu item' };
        item.click();
        for (let i = 0; i < 40 && sent.length === 0; i++) await wait(100);
        return { typed: sent.join('') };
      } finally {
        session.writeInput = write;
      }
    }`,
  );
  check(
    typed?.typed === `#${FIRST.number} `,
    `issues: "Reference in prompt" types \`#${FIRST.number} \` into the task's session (${JSON.stringify(typed)})`,
  );

  const ado = await openTab(until, 'p3', 't3', 'Work items');
  check(
    ado && ado.slice(0, 4).join() === 'Files,History,Agent,Work items',
    `issues: the Azure DevOps task's tab says "Work items" (${JSON.stringify(ado)})`,
  );
}
