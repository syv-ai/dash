// The task sidebar's Issues view (features/issues) on the fixture's GitHub
// project, whose `gh` stub lists SMOKE_ISSUES once signed in
// (scripts/instance/fixture.mjs): its tab after Agent, the offer to sign gh
// in while it is signed out and its "Check again", which lists them once it
// is; the pager, turned to the last page and back; the filter row, set
// to what is assigned to me, then to the closed ones, folded with both kept, and cleared; the cards, one with its label's colour, author, linked PR and state's colour,
// expanding to its body and comment and folding again over them; "Reference in
// prompt" typing `#3 ` into the task's session; and the Azure DevOps
// project's tab, named "Issues" as on GitHub, listing the stand-in's work items
// (fakeAdo.mjs), one expanding to its text and comment. cdp.mjs calls this
// with its page helpers.

import { SMOKE_BACKLOG, SMOKE_ISSUES } from '../instance/fixture.mjs';
import { FAKE_ADO_BACKLOG, FAKE_ADO_WORK_ITEMS } from './fakeAdo.mjs';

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

/** Turn the list to its next page, read it, and turn it back: the pager's words
 *  on each, the last page's titles and how many cards the first has again. */
const turnPages = (inPage) =>
  inPage(
    `async () => {
      ${HELPERS}
      const pager = () => document.querySelector('[data-pane=list] nav');
      const words = () => pager()?.innerText.trim();
      const turn = async (title) => {
        pager()?.querySelector('button[aria-label="' + title + '"]')?.click();
        // Past what a press waits before it asks.
        await wait(600);
        for (let i = 0; i < 50 && cards().length === 0; i++) await wait(100);
      };
      const first = words();
      await turn('Next page');
      const last = { words: words(), titles: cards().map((c) => c.querySelector('h3')?.textContent) };
      await turn('Previous page');
      return { first, last, back: words(), cards: cards().length };
    }`,
  );

/** Unfold the filters and set two of them, reading the list after each: what is
 *  assigned to me, then of that the closed; fold the row on them, then clear them and fold it. */
const filterList = (inPage) =>
  inPage(
    `async () => {
      ${HELPERS}
      const list = document.querySelector('[data-pane=list]');
      const chips = () => [...list.querySelectorAll('[aria-label=Filters] button')];
      const words = () => chips().map((b) => b.innerText.trim());
      const settled = async () => {
        // Past what a pick waits before it asks.
        await wait(600);
        for (let i = 0; i < 50 && list.querySelector('[role=status]'); i++) await wait(100);
      };
      const pick = async (text, choice) => {
        press(chips().find((b) => b.innerText.trim() === text));
        await wait(500);
        const rows = [...document.querySelectorAll('[role=menuitemradio], [role=option]')];
        rows.find((r) => r.textContent === choice)?.click();
        await settled();
      };
      const toggle = list.querySelector('button[aria-label^="Filter "]');
      toggle.click();
      await wait(500);
      await pick('Assigned to', 'Me');
      const mine = { chips: words(), titles: cards().map((c) => c.querySelector('h3')?.textContent) };
      await pick('Open', 'Closed');
      const none = { cards: cards().length, says: list.innerText.includes('match the filters') };
      toggle.click();
      await wait(600);
      const kept = { count: toggle.innerText.trim(), cards: cards().length, folded: toggle.getAttribute('aria-pressed') === 'false' };
      toggle.click();
      await wait(600);
      [...list.querySelectorAll('[aria-label=Filters] button')].find((b) => b.innerText.trim() === 'Clear filters')?.click();
      await settled();
      toggle.click();
      await wait(600);
      return { mine, none, kept, count: toggle.innerText.trim(), cards: cards().length, folded: toggle.getAttribute('aria-pressed') === 'false' };
    }`,
  );

/** Whether `filterList` read the first item alone as assigned to me, none closed, both kept while folded, and a full page once cleared. */
const filtered = (read, [mine]) =>
  read.mine.chips.includes('Assigned to: Me') &&
  read.mine.titles.join() === mine.title &&
  read.none.cards === 0 &&
  read.none.says &&
  read.kept.count === '2' &&
  read.kept.cards === 0 &&
  read.kept.folded &&
  read.count === '' &&
  read.cards === 25 &&
  read.folded;

/** Whether `turnPages` read two pages, the second with the backlog's last two. */
const turned = (read, backlog) =>
  read.first === 'Page 1 of 2' &&
  read.last.words === 'Page 2 of 2' &&
  read.last.titles.join() ===
    backlog
      .slice(-2)
      .map((i) => i.title)
      .join() &&
  read.back === 'Page 1 of 2' &&
  read.cards === 25;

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
      // Mid-fold, the text under the pointer can still be covered.
      if (el?.querySelector('.collapse-grid')?.getAnimations().length) return null;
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

/** What the card titled `title` says of its item, as it shows: its state's
 *  words and icon colour, its first label's dot, its links and its facts. */
const readCard = (until, title) =>
  until(
    `() => {
      ${HELPERS}
      const el = card(${JSON.stringify(title)});
      const state = el?.querySelector('svg[aria-label]');
      if (!state) return null;
      const dot = [...el.querySelectorAll('span')].find((s) => s.style.getPropertyValue('--dot'));
      return {
        state: state.getAttribute('aria-label'),
        colour: getComputedStyle(state).color,
        dot: dot && getComputedStyle(dot).backgroundColor,
        links: Object.fromEntries([...el.querySelectorAll('a')].map((a) => [a.textContent, a.href])),
        facts: el.querySelector('p')?.innerText,
      };
    }`,
  );

/** Fold the open card titled `title`: whether its text was still in it as it began to, and is hidden after. */
const foldCard = (inPage, title, text) =>
  inPage(
    `async () => {
      ${HELPERS}
      const el = card(${JSON.stringify(title)});
      const fold = el.querySelector('.collapse-grid');
      const tall = fold.getBoundingClientRect().height;
      el.querySelector('button[data-stretched]').click();
      await wait(50);
      const kept = fold.textContent.includes(${JSON.stringify(text)});
      await wait(800);
      return { tall: tall > 0, kept, height: fold.getBoundingClientRect().height, shown: el.innerText.includes(${JSON.stringify(text)}) };
    }`,
  );

/** Whether the titles listed begin with `items`' own. */
const startsWith = (titles, items) => items.every((item, i) => titles[i] === item.title);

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
    listed && startsWith(listed, SMOKE_ISSUES),
    `issues: ${offer ? '"Check again", signed in, lists' : 'it lists'} the open issues as cards (${JSON.stringify(listed)})`,
  );
  if (!listed) return;

  const paged = await turnPages(inPage);
  check(
    turned(paged, SMOKE_BACKLOG),
    `issues: the pager turns to the second page of the issues and back (${JSON.stringify(paged)})`,
  );

  const narrowed = await filterList(inPage);
  check(
    filtered(narrowed, SMOKE_ISSUES),
    `issues: the filters narrow the issues listed, stay set while folded, and clearing them lists all again (${JSON.stringify(narrowed)})`,
  );

  const facts = await readCard(until, FIRST.title);
  check(
    facts?.state === 'Open issue' &&
      facts.dot === 'rgb(215, 58, 74)' &&
      facts.links[FIRST.author.login] === `https://github.com/${FIRST.author.login}` &&
      facts.links.smoke === 'https://github.com/smoke' &&
      facts.links[`#${FIRST.linkedPr.number}`] === FIRST.linkedPr.url &&
      facts.facts.includes(`${FIRST.author.login} opened `),
    `issues: #${FIRST.number}'s card has its label's colour, its author and assignee as links, its date and its PR (${JSON.stringify(facts)})`,
  );

  const expanded = await expandCard(until, FIRST.title, [FIRST.body, COMMENT]);
  check(
    expanded?.expanded === 'true' && expanded.comments && expanded.own,
    `issues: a press on #${FIRST.number} shows its body and comment in its card, where a press lands on the text, not the row (${JSON.stringify(expanded)})`,
  );

  const folded = await foldCard(inPage, FIRST.title, FIRST.body);
  check(
    folded.tall && folded.kept && folded.height === 0 && !folded.shown,
    `issues: a second press folds the card over its text (${JSON.stringify(folded)})`,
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

  const ado = await openTab(until, 'p3', 't3', 'Issues');
  check(
    ado && ado.slice(0, 4).join() === 'Files,History,Agent,Issues',
    `issues: the Azure DevOps task's tab says "Issues" (${JSON.stringify(ado)})`,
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
    items && startsWith(items, FAKE_ADO_WORK_ITEMS),
    `issues: the Azure DevOps project lists its work items as cards (${JSON.stringify(items)})`,
  );
  if (!items) return;
  const pagedItems = await turnPages(inPage);
  check(
    turned(pagedItems, FAKE_ADO_BACKLOG),
    `issues: the pager turns to the second page of the work items and back (${JSON.stringify(pagedItems)})`,
  );
  const narrowedItems = await filterList(inPage);
  check(
    filtered(narrowedItems, FAKE_ADO_WORK_ITEMS),
    `issues: the filters narrow the work items listed, stay set while folded, and clearing them lists all again (${JSON.stringify(narrowedItems)})`,
  );
  const [ITEM] = FAKE_ADO_WORK_ITEMS;
  const itemFacts = await readCard(until, ITEM.title);
  check(
    itemFacts?.state === `${ITEM.state} ${ITEM.type}` &&
      itemFacts.colour === 'rgb(0, 122, 204)' &&
      itemFacts.links[`#${ITEM.prs[0]}`]?.endsWith(`/pullrequest/${ITEM.prs[0]}`) &&
      itemFacts.facts.startsWith(`${ITEM.type} · ${ITEM.state} · ${ITEM.author} opened `) &&
      itemFacts.facts.endsWith(`Assigned to ${ITEM.assignee}`),
    `issues: work item #${ITEM.id}'s card has its state in its process's colour, its people, date and PR (${JSON.stringify(itemFacts)})`,
  );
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
