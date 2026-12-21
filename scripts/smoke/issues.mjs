// The task sidebar's Issues view (features/issues) on the fixture's GitHub
// project, whose `gh` stub lists SMOKE_ISSUES once signed in
// (scripts/instance/fixture.mjs): its tab after Agent, the offer to sign gh
// in while it is signed out and its "Check again", which lists them once it
// is; the cards, one expanding to its body and comment; "Reference in
// prompt" typing `#3 ` into the task's session; and the Azure DevOps
// project's tab named "Work items", listing the stand-in's work items
// (fakeAdo.mjs), one expanding to its text and comment. cdp.mjs calls this
// with its page helpers.

import { SMOKE_ISSUES } from '../instance/fixture.mjs';
import { FAKE_ADO_WORK_ITEMS } from './fakeAdo.mjs';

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

/**
 * Signed out, the list's offer to connect: sign the CLI in (`signIn`) and
 * press "Check again". The command it offered, or null when it offered none;
 * false when it can't sign in (no --fresh).
 */
async function signInFromOffer(inPage, signIn) {
  const offer = await inPage(
    `async () => {
      ${HELPERS}
      await wait(1500);
      return document.querySelector('[data-pane=list] code')?.textContent ?? null;
    }`,
  );
  if (!offer) return null;
  if (!signIn) return false;
  signIn();
  await inPage(
    `() => [...document.querySelectorAll('[data-pane=list] button')].find((b) => b.textContent === 'Check again')?.click()`,
  );
  return offer;
}

/** Expand the card titled `title` and read it: whether it says each of `texts`, and
 *  whether its first text, where a press lands on it, is its own (selectable),
 *  not the head's toggle. */
const expandCard = (until, title, texts) =>
  until(
    `async () => {
      ${HELPERS}
      const head = () => card(${JSON.stringify(title)})?.querySelector('button[data-stretched]');
      if (head()?.getAttribute('aria-expanded') !== 'true') head()?.click();
      await wait(200);
      const el = card(${JSON.stringify(title)});
      const text = el?.innerText ?? '';
      const texts = ${JSON.stringify(texts)};
      if (!texts.every((t) => text.includes(t))) return null;
      const body = [...el.querySelectorAll('p, li')].find((p) => p.textContent.includes(texts[0]));
      const box = body.getBoundingClientRect();
      const hit = document.elementFromPoint(box.left + 4, box.top + box.height / 2);
      return {
        expanded: head().getAttribute('aria-expanded'),
        comments: text.includes('Comments'),
        own: !!hit && body.contains(hit) && !hit.closest('button'),
      };
    }`,
  );

export async function issuesChecks({ inPage, until, check, signIn, signInAz }) {
  const shown = await openTab(until, 'p2', 't2', 'Issues');
  check(
    shown && shown.slice(0, 4).join() === 'Files,History,Agent,Issues',
    `issues: the GitHub task's sidebar has an Issues tab after Agent (${JSON.stringify(shown)})`,
  );
  if (!shown) return;

  // gh is signed out on a fresh run until a check signs it in (connectForge.mjs runs before).
  const offer = await signInFromOffer(inPage, signIn);
  if (offer)
    check(offer === 'gh auth login', `issues: signed out, it offers \`gh auth login\` (${offer})`);
  if (offer === false) {
    console.log('skip  issues: listing them needs --fresh (its gh stub signs in)');
    return;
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

  const expanded = await expandCard(until, FIRST.title, [FIRST.body, COMMENT]);
  check(
    expanded?.expanded === 'true' && expanded.comments && expanded.own,
    `issues: a press on #${FIRST.number} shows its body and comment in its card, where a press lands on the text, not the row (${JSON.stringify(expanded)})`,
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
  if (!ado) return;

  // az is signed out on a fresh run unless the azureCli group signed it in.
  if ((await signInFromOffer(inPage, signInAz)) === false) {
    console.log('skip  issues: listing work items needs --fresh (its az stub signs in)');
    return;
  }
  const items = await until(
    `() => {
      ${HELPERS}
      const titles = cards().map((c) => c.querySelector('h3')?.textContent);
      return titles.length >= 2 && titles;
    }`,
  );
  check(
    JSON.stringify(items) === JSON.stringify(FAKE_ADO_WORK_ITEMS.map((i) => i.title)),
    `issues: the Azure DevOps project lists its work items as cards (${JSON.stringify(items)})`,
  );
  if (!items) return;
  const [ITEM] = FAKE_ADO_WORK_ITEMS;
  const item = await expandCard(until, ITEM.title, [
    'The smoke work item body.',
    'It smokes',
    'A smoke comment.',
  ]);
  check(
    item?.expanded === 'true' && item.comments && item.own,
    `issues: a press on work item #${ITEM.id} shows its text, acceptance criteria and comment (${JSON.stringify(item)})`,
  );
}
