// No hand-made controls (lint: guard/role-*, click-target, key-target): what
// the page holds, and the task cards on a project's overview, which hold
// controls of their own and so act through their title, a `stretched`
// Button in a `stretch-host`. cdp.mjs calls these with its page helpers.

import { sleep } from '../instance/process.mjs';

const KEYS = {
  Tab: { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 },
  Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' },
  Space: { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' },
};

/** Every control in the page is a real one: no `role="button"`, an `<a>`
 *  only with an `href`, a checkbox only Radix's `<button>`. */
export async function noHandMadeControlChecks({ inPage, check }, where) {
  const found = await inPage(() => {
    const describe = (el) => el.outerHTML.slice(0, 120);
    return [
      ...document.querySelectorAll('[role=button], a:not([href]), [role=checkbox]:not(button)'),
    ].map(describe);
  });
  check(
    found?.length === 0,
    `controls (${where}): none hand-made, no role=button, no <a> without an href (${JSON.stringify(found)})`,
  );
}

/**
 * The fixture's first project's overview: its task cards. A press anywhere on
 * a card but its own controls is its title's (hit-tested), Tab reaches the
 * title, and Enter or Space on it opens the task.
 */
export async function taskCardChecks({ send, inPage, until, check }) {
  async function key(name) {
    const { text, ...k } = KEYS[name];
    await send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', text, ...k });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...k });
    await sleep(150);
  }
  // A card: the `stretch-host` around a task's title, marked for the checks
  // below.
  const CARD = '[data-smoke-card]';
  const open = () =>
    until(() => {
      document.querySelector('[data-smoke-card]')?.removeAttribute('data-smoke-card');
      const project = document.querySelector('[role=treeitem][data-key="p:p1"]');
      if (project?.dataset.selected !== 'true') project?.click();
      // The overview shown: a task's view stays mounted out of sight.
      const title = [...document.querySelectorAll('[data-stretched]')].find((b) =>
        b.checkVisibility(),
      );
      const host = title?.closest('.stretch-host');
      host?.setAttribute('data-smoke-card', '');
      return !!host;
    });
  // An editor left open by a group before opens the task expanded, which
  // folds the app sidebar to its rail: no task rows there to read, nor the
  // project's to go back to the overview by.
  await inPage(async () => {
    document.querySelector('[aria-label="Close editor"]')?.click();
    await new Promise((r) => setTimeout(r, 600));
  });
  if (!check(await open(), 'task card: the project overview lists its tasks as cards')) return;

  const hits = await inPage((card) => {
    const el = document.querySelector(card);
    const title = el.querySelector('[data-stretched]');
    const at = (target) => {
      target.scrollIntoView({ block: 'center' });
      const r = target.getBoundingClientRect();
      return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    };
    // The footer's "Updated …" caption: text, not a control.
    const caption = [...el.querySelectorAll('span')].find((s) =>
      s.textContent.startsWith('Updated'),
    );
    const own = [...el.querySelectorAll('button')].find((b) => b !== title);
    return {
      title: title?.textContent ?? null,
      caption: caption ? at(caption) === title : null,
      own: own ? own.contains(at(own)) : null,
    };
  }, CARD);
  const said = (v) => JSON.stringify(v);
  check(
    hits.caption === true && hits.own === true,
    `task card: a press on its text is its title's, on its own buttons theirs (${said(hits)})`,
  );

  // Tab from the card's start reaches its title before anything in it.
  await inPage((card) => {
    const el = document.querySelector(card);
    const before = document.createElement('span');
    before.tabIndex = 0;
    before.dataset.smokeStart = '';
    el.before(before);
    before.focus();
  }, CARD);
  await key('Tab');
  const reached = await inPage((card) => {
    document.querySelector('[data-smoke-start]')?.remove();
    const host = document.querySelector(card);
    const title = host?.querySelector('[data-stretched]');
    return {
      title: document.activeElement === title,
    };
  }, CARD);
  check(reached?.title, 'task card: Tab reaches its title, a button');
  // Past the wash's fade (duration-quick): the key's focus is the card's
  // wash, not a ring on the title or the card.
  await sleep(400);
  const washed = await inPage((card) => {
    const host = document.querySelector(card);
    const title = host?.querySelector('[data-stretched]');
    return {
      wash: getComputedStyle(host, '::before').opacity,
      cardRing: getComputedStyle(host).outlineStyle,
      titleRing: title && getComputedStyle(title).outlineStyle,
    };
  }, CARD);
  check(
    washed?.wash === '1' && washed?.cardRing === 'none' && washed?.titleRing === 'none',
    `task card: the focused title washes the whole card, no ring (${JSON.stringify(washed)})`,
  );

  for (const name of ['Enter', 'Space']) {
    await open();
    const task = await inPage((card) => {
      const title = document.querySelector(card)?.querySelector('[data-stretched]');
      title?.focus();
      return document.activeElement === title ? title.textContent : null;
    }, CARD);
    await key(name);
    const opened =
      task &&
      (await until(
        (name) =>
          [...document.querySelectorAll('[role=treeitem][data-selected=true]')].some(
            (row) => row.dataset.key.startsWith('t:') && row.textContent.includes(name),
          ),
        task,
      ));
    check(opened, `task card: ${name} on its title opens the task (${said(task)})`);
  }
}

/**
 * The gallery's "Stretched controls" (`StretchedControls`): a PR card, which
 * acts through its stretched title, and a review note's row, which acts
 * through its label button; each counts its presses in `data-pressed`.
 * Presses are the browser's own (CDP's Input domain), so hit-testing and
 * pointer-events decide where they land.
 */
export async function galleryStretchedChecks({ send, inPage, check }) {
  const said = (v) => JSON.stringify(v);
  /** The centre of the first `selector` in the `data-gallery=name` holder. */
  const centre = (name, selector) =>
    inPage(
      (name, selector) => {
        const el = document.querySelector(`[data-gallery="${name}"] ${selector}`);
        if (!el) return null;
        el.scrollIntoView({ block: 'center' });
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      },
      name,
      selector,
    );
  const pressed = (name) =>
    inPage(
      (name) => Number(document.querySelector(`[data-gallery="${name}"]`)?.dataset.pressed),
      name,
    );
  async function press(name, selector) {
    const at = await centre(name, selector);
    if (!at) return null;
    const before = await pressed(name);
    for (const type of ['mousePressed', 'mouseReleased'])
      await send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
    await sleep(150);
    return (await pressed(name)) - before;
  }

  const card = await inPage(() => {
    const title = document.querySelector('[data-gallery="pr-card"] [data-stretched]');
    return title && { name: title.textContent, tag: title.tagName };
  });
  check(
    card?.tag === 'BUTTON' && card.name.startsWith('Review ') && !card.name.includes('#'),
    `PR card: its title is a button named "Review " and what it shows (${said(card)})`,
  );
  const onLine = await press('pr-card', 'p');
  check(onLine === 1, `PR card: a press on its merge line is its title's (${said(onLine)})`);
  // A mark with a tip keeps the pointer for it (docs/styling.md): no press.
  const onMark = await press('pr-card', '[data-tip]');
  check(
    onMark === 0,
    `PR card: a press on its tooltipped state icon is no press (${said(onMark)})`,
  );

  // The card as a list's row: Space shows its description and reviews
  // nothing (the title is a button, which the browser clicks on Space's
  // release unless the list's keydown kept it), Enter reviews it once.
  const keyOn = async (k) => {
    await inPage(() =>
      document.querySelector('[data-gallery="pr-card"] [data-stretched]')?.focus(),
    );
    const before = await pressed('pr-card');
    await send('Input.dispatchKeyEvent', { type: 'keyDown', ...k });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...k });
    await sleep(200);
    const shown = await inPage(
      () => document.querySelector('[data-gallery="pr-card"]')?.dataset.described === 'true',
    );
    return { reviews: (await pressed('pr-card')) - before, shown };
  };
  const SPACE = { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' };
  const spaced = await keyOn(SPACE);
  const spacedAgain = await keyOn(SPACE);
  const entered = await keyOn({
    key: 'Enter',
    code: 'Enter',
    windowsVirtualKeyCode: 13,
    text: '\r',
  });
  check(
    spaced.reviews === 0 && spaced.shown && spacedAgain.reviews === 0 && !spacedAgain.shown,
    `PR card: Space shows its description and hides it again, reviewing nothing (${said([spaced, spacedAgain])})`,
  );
  check(entered.reviews === 1, `PR card: Enter reviews it once (${said(entered)})`);

  const onSecond = await press('note-row', '.type-caption');
  check(onSecond === 1, `note row: a press on its second line is its label's (${said(onSecond)})`);
  const onIcon = await press('note-row', 'svg');
  check(onIcon === 1, `note row: a press on its leading icon is its label's (${said(onIcon)})`);
  const onOwn = await press('note-row', '[aria-label="Delete"]');
  check(onOwn === 0, `note row: a press on its own button stays that button's (${said(onOwn)})`);
}
