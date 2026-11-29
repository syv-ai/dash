// Segmented and the tab strips' interactive behaviour, which the Node tests
// cannot reach (no DOM there): cdp.mjs calls these with its page helpers. The
// gallery's "Segmented · ViewTabs" section holds a "Changes filter" row at
// 320px (Changed 4, All files, Staged 12, Stash: off, "Nothing stashed") and a
// "Rail filter" copy at 56px, and the views Files 3, History, Agent as
// "Folder views" and "Pill views" (one value), counting reselects in
// [data-gallery-reselected]; its "PillTab" section holds closable tabs.
//
// A press is the pointer and mouse events a real one fires, in order, so a
// control that acts on press and one that acts on click both see it.

/** In the page: the helpers the checks below run with, by aria-label. */
const PAGE_HELPERS = `
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
  const group = (label) => document.querySelector('[aria-label="' + label + '"]');
  const radios = (label) => [...group(label).querySelectorAll('[role=radio]')];
  const tabs = (label) => [...group(label).querySelectorAll('[role=tab]')];
  const named = (els, name) => els.find((el) => el.textContent.trim().startsWith(name));
  const radio = (label, name) => named(radios(label), name);
  const tab = (label, name) => named(tabs(label), name);
  const nameOf = (el, names) => names.find((n) => el?.textContent.trim().startsWith(n)) ?? null;
  const FILTERS = ['Changed', 'All files', 'Staged', 'Stash'];
  const VIEWS = ['Files', 'History', 'Agent'];
  // A segment's label: the element holding just its text.
  const labelsOf = (el) => [...el.querySelectorAll('*')].filter((s) => FILTERS.includes(s.textContent));
  const checked = (label) =>
    nameOf(radios(label).find((r) => r.getAttribute('aria-checked') === 'true'), FILTERS);
  const selected = (label, names = VIEWS) =>
    nameOf(tabs(label).find((t) => t.getAttribute('aria-selected') === 'true'), names);
  const press = (el, { button = 0, detail = 1 } = {}) => {
    const o = { bubbles: true, cancelable: true, composed: true, button, detail, pointerType: 'mouse', isPrimary: true, view: window };
    // A pointer event's detail is 0, as Chrome sends it; the mouse events count the clicks.
    el.dispatchEvent(new PointerEvent('pointerdown', { ...o, detail: 0, buttons: button === 0 ? 1 : 4 }));
    el.dispatchEvent(new MouseEvent('mousedown', { ...o, buttons: button === 0 ? 1 : 4 }));
    el.dispatchEvent(new PointerEvent('pointerup', { ...o, detail: 0 }));
    el.dispatchEvent(new MouseEvent('mouseup', o));
    el.dispatchEvent(new MouseEvent(button === 0 ? 'click' : 'auxclick', o));
  };
  const doubleClick = (el) => {
    press(el, { detail: 1 });
    press(el, { detail: 2 });
    el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, detail: 2, view: window }));
  };
  // One sideways swipe: a step's worth of travel, then quiet past the gesture's end.
  const swipe = async (el, dx) => {
    el.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaX: dx, deltaMode: 0 }));
    await wait(400);
  };
  const reselected = () => Number(document.querySelector('[data-gallery-reselected]').dataset.galleryReselected);
  const box = (el) => {
    const b = el.getBoundingClientRect();
    return [b.left, b.top, b.width, b.height].map((n) => Math.round(n));
  };
  // A strip's sliding surface: its first child (TabIndicator).
  const indicator = (label) => group(label).firstElementChild;
  const near = (a, b, px = 1) => a.every((n, i) => Math.abs(n - b[i]) <= px);
`;

/** Run `body` (an async function's body, with the helpers in scope) in the page. */
const inPageWith = (inPage, body) => inPage(`async () => { ${PAGE_HELPERS} ${body} }`);

const KEYS = {
  Tab: { code: 'Tab', keyCode: 9 },
  ArrowLeft: { code: 'ArrowLeft', keyCode: 37 },
  ArrowRight: { code: 'ArrowRight', keyCode: 39 },
  Enter: { code: 'Enter', keyCode: 13, text: '\r' },
  ' ': { code: 'Space', keyCode: 32, text: ' ' },
};

/** A real key press on the focused element (CDP input, so Tab moves focus and
 *  Space clicks a button), optionally with Shift. */
async function key(send, name, { shift = false } = {}) {
  const { code, keyCode, text } = KEYS[name];
  const base = { key: name, code, windowsVirtualKeyCode: keyCode, modifiers: shift ? 8 : 0 };
  await send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...base, text });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  await new Promise((r) => setTimeout(r, 80));
}

/** The gallery's Segmented rows: clicks, a disabled option, the density at each width. */
export async function gallerySegmentedChecks({ inPage, check, send }) {
  const run = (body) => inPageWith(inPage, body);

  const clicks = await run(`
    const label = 'Changes filter';
    press(radio(label, 'All files'));
    await wait(100);
    const picked = checked(label);
    press(radio(label, 'All files'));
    await wait(100);
    const again = checked(label);
    const stash = radio(label, 'Stash');
    press(stash);
    await wait(100);
    const offPressed = checked(label);
    // Its tooltip, the one its aria-describedby names while open.
    const tip = () => document.getElementById(stash.getAttribute('aria-describedby'))?.textContent ?? '';
    const b = stash.getBoundingClientRect();
    const at = { clientX: b.left + 4, clientY: b.top + 4, pointerType: 'mouse', bubbles: true };
    stash.dispatchEvent(new PointerEvent('pointermove', at));
    // Past the tooltip's 1s hover delay.
    await wait(1300);
    const onHover = tip();
    stash.dispatchEvent(new PointerEvent('pointerleave', { ...at, clientX: b.left - 1 }));
    await wait(100);
    document.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'mouse', clientX: 0, clientY: 0 }));
    await wait(500);
    press(radio(label, 'Changed'));
    await wait(100);
    return { picked, again, offPressed, ariaDisabled: stash.getAttribute('aria-disabled'), onHover, back: checked(label) };
  `);
  check(clicks.picked === 'All files', `segmented: a click selects its segment (${clicks.picked})`);
  check(
    clicks.again === 'All files',
    `segmented: clicking the selected segment keeps it (${clicks.again})`,
  );
  check(
    clicks.offPressed === 'All files' &&
      clicks.ariaDisabled === 'true' &&
      clicks.onHover.includes('Nothing stashed'),
    `segmented: a disabled option is inert and still shows its tip (${JSON.stringify(clicks)})`,
  );

  const fit = await run(`
    const label = 'Changes filter';
    const host = document.querySelector('[data-gallery-fit]');
    const row = group(label);
    // What each density shows: the counts as badges (full); the labels' room
    // (padding, loose until tight); a label cut short (truncated).
    const read = () => {
      const rs = radios(label);
      const badge = rs.some((r) =>
        [...r.querySelectorAll('*')].some((el) => el.children.length === 0 && /^\\d+$/.test(el.textContent) && el.getBoundingClientRect().width > 4),
      );
      const pad = parseFloat(getComputedStyle(rs[0]).paddingLeft);
      const cut = rs.some((r) => labelsOf(r).some((s) => s.scrollWidth > s.clientWidth + 0.5));
      return { badge, pad, cut };
    };
    const loose = read().pad;
    const densityOf = ({ badge, pad, cut }) =>
      cut ? 'truncated' : badge ? 'full' : pad < loose ? 'tight' : 'uncounted';
    const initial = densityOf(read());
    const seen = [];
    for (let w = 560; w >= 80; w -= 4) {
      host.style.width = w + 'px';
      await frame();
      await frame();
      const d = densityOf(read());
      if (seen[seen.length - 1] !== d) seen.push(d);
    }
    host.style.width = '';
    await frame();
    await frame();
    const restored = densityOf(read());
    // The tooltip wrapper never remounts the button: focus stays on it as the density changes.
    const focused = radio(label, 'Changed');
    focused.focus();
    host.style.width = '200px';
    await frame();
    await frame();
    const kept = document.activeElement === focused && focused.isConnected && densityOf(read()) !== 'full';
    host.style.width = '';
    focused.blur();
    const rail = group('Rail filter');
    const railFits = rail.scrollWidth <= rail.parentElement.clientWidth + 1;
    const railCut = radios('Rail filter').some((r) => labelsOf(r).some((s) => s.scrollWidth > s.clientWidth + 0.5));
    return { seen, initial, restored, kept, railFits, railCut, loose, rowWidth: row.clientWidth };
  `);
  check(
    JSON.stringify(fit.seen) === JSON.stringify(['full', 'uncounted', 'tight', 'truncated']),
    `segmented: density falls full → uncounted → tight → truncated (${fit.seen.join(' → ')})`,
  );
  check(
    fit.restored === fit.initial,
    `segmented: back at 320px it is as it was (${fit.initial} → ${fit.restored})`,
  );
  check(
    fit.kept,
    'segmented: a density change keeps focus on the segment (the button never remounts)',
  );
  check(
    fit.railFits && fit.railCut,
    `segmented: at the 56px rail it truncates within its width (${JSON.stringify(fit)})`,
  );

  // The keys: one Tab stop, the arrows move focus (wrapping) and Space picks.
  const focused = () =>
    run(`
      const el = document.activeElement;
      return { group: el?.closest('[role=radiogroup]')?.getAttribute('aria-label') ?? null, name: nameOf(el, FILTERS), checked: checked('Changes filter') };
    `);
  await run(
    `press(radio('Changes filter', 'Changed')); radio('Changes filter', 'Changed').focus();`,
  );
  await key(send, 'Tab');
  const tabbedOut = await focused();
  await key(send, 'Tab', { shift: true });
  const tabbedIn = await focused();
  await key(send, 'ArrowRight');
  const right = await focused();
  await key(send, 'ArrowLeft');
  await key(send, 'ArrowLeft');
  const wrapped = await focused();
  await key(send, 'ArrowLeft');
  await key(send, ' ');
  const spaced = await focused();
  await key(send, 'ArrowRight');
  await key(send, ' ');
  const offSpaced = await focused();
  await run(`press(radio('Changes filter', 'Changed')); document.activeElement.blur();`);
  check(
    tabbedOut.group === 'Rail filter' &&
      tabbedIn.group === 'Changes filter' &&
      tabbedIn.name === 'Changed',
    `segmented: Tab leaves the row from any segment and Shift+Tab comes back to the selected one (${JSON.stringify({ tabbedOut, tabbedIn })})`,
  );
  check(
    right.name === 'All files' &&
      right.checked === 'Changed' &&
      wrapped.name === 'Stash' &&
      spaced.name === 'Staged' &&
      spaced.checked === 'Staged',
    `segmented: arrow keys move focus and wrap; Space selects (${JSON.stringify({ right, wrapped, spaced })})`,
  );
  check(
    offSpaced.name === 'Stash' && offSpaced.checked === 'Staged',
    `segmented: Space on an option that is off picks nothing (${JSON.stringify(offSpaced)})`,
  );
}

/** The gallery's view tabs and pill tabs: clicks, the indicator, the double click, the wheel, closing. */
export async function galleryTabChecks({ inPage, check, send }) {
  const run = (body) => inPageWith(inPage, body);

  const basics = await run(`
    press(tab('Folder views', 'Files'));
    await wait(500);
    const before = reselected();
    press(tab('Folder views', 'History'));
    await wait(500);
    const out = {
      folder: selected('Folder views'),
      pill: selected('Pill views'),
      reselects: reselected() - before,
    };
    for (const label of ['Folder views', 'Pill views']) {
      out[label] = { ind: box(indicator(label)), tab: box(tab(label, 'History')), shown: getComputedStyle(indicator(label)).visibility };
    }
    return out;
  `);
  check(
    basics.folder === 'History' && basics.pill === 'History' && basics.reselects === 0,
    `tabs: a click selects its view, and is no reselect (${JSON.stringify(basics)})`,
  );
  for (const label of ['Folder views', 'Pill views']) {
    const b = basics[label];
    check(
      b.shown === 'visible' && b.ind.every((n, i) => Math.abs(n - b.tab[i]) <= 1),
      `tabs: ${label}: the indicator box equals the active tab's (${b.ind} vs ${b.tab})`,
    );
  }

  const calm = await inPage(() =>
    parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--motion-calm')),
  );
  const slide = await run(`
    const label = 'Folder views';
    const ind = indicator(label);
    const from = box(ind)[0];
    press(tab(label, 'Agent'));
    await frame();
    const anim = ind.getAnimations()[0];
    const duration = anim?.effect.getComputedTiming().duration ?? null;
    await wait(120);
    const mid = box(ind)[0];
    await wait(${calm} + 200);
    const to = box(ind)[0];
    const target = box(tab(label, 'Agent'))[0];
    // Interrupted: from where it shows, not from the start.
    press(tab(label, 'Files'));
    await wait(100);
    const before = box(ind)[0];
    press(tab(label, 'History'));
    await frame();
    const after = box(ind)[0];
    await wait(${calm} + 200);
    const settled = box(ind)[0];
    return { from, duration, mid, to, target, before, after, settled, history: box(tab(label, 'History'))[0], running: ind.getAnimations().length };
  `);
  check(
    slide.duration === calm &&
      slide.mid > Math.min(slide.from, slide.to) &&
      slide.mid < Math.max(slide.from, slide.to) &&
      Math.abs(slide.to - slide.target) <= 1,
    `tabs: the indicator slides on the calm token (${calm}ms) to the new tab (${JSON.stringify(slide)})`,
  );
  check(
    slide.after >= Math.min(slide.before, slide.history) - 2 &&
      slide.after <= Math.max(slide.before, slide.history) + 2 &&
      Math.abs(slide.settled - slide.history) <= 1 &&
      slide.running === 0,
    `tabs: an interrupted slide resumes from midway (${slide.before} → ${slide.after} → ${slide.settled})`,
  );

  await send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
  });
  try {
    const jump = await run(`
      const label = 'Folder views';
      press(tab(label, 'Agent'));
      await frame();
      return { running: indicator(label).getAnimations().length, ind: box(indicator(label)), tab: box(tab(label, 'Agent')) };
    `);
    check(
      jump.running === 0 && jump.ind.every((n, i) => Math.abs(n - jump.tab[i]) <= 1),
      `tabs: under reduced motion the indicator jumps (${JSON.stringify(jump)})`,
    );
  } finally {
    await send('Emulation.setEmulatedMedia', { features: [] });
  }

  const reselect = await run(`
    const out = {};
    for (const label of ['Folder views', 'Pill views']) {
      press(tab(label, 'Files'));
      await wait(500);
      const before = reselected();
      doubleClick(tab(label, 'Files'));
      await wait(100);
      const onActive = { reselects: reselected() - before, view: selected(label) };
      doubleClick(tab(label, 'History'));
      await wait(100);
      out[label] = { onActive, onOther: { reselects: reselected() - before - onActive.reselects, view: selected(label) } };
    }
    return out;
  `);
  for (const [label, r] of Object.entries(reselect)) {
    check(
      r.onActive.reselects === 1 &&
        r.onActive.view === 'Files' &&
        r.onOther.reselects === 0 &&
        r.onOther.view === 'History',
      `tabs: ${label}: a double click on the active tab calls onReselect, a double click that selects does not (${JSON.stringify(r)})`,
    );
  }

  const wheel = await run(`
    const label = 'Pill views';
    press(tab(label, 'Files'));
    await wait(500);
    await swipe(group(label), 60);
    const next = selected(label);
    await swipe(group(label), -60);
    const back = selected(label);
    await swipe(group('Folder views'), 60);
    const folder = selected('Folder views');
    return { next, back, folder };
  `);
  check(
    wheel.next === 'History' && wheel.back === 'Files' && wheel.folder === 'History',
    `tabs: a sideways swipe over the tabs steps to the next view and back (${JSON.stringify(wheel)})`,
  );

  // The keys: one Tab stop; the arrows move focus (wrapping) without
  // switching; Enter or Space switches.
  const focusedTab = () =>
    run(`
      const el = document.activeElement;
      return { strip: el?.closest('[role=tablist]')?.getAttribute('aria-label') ?? null, name: nameOf(el, VIEWS), selected: selected('Folder views') };
    `);
  await run(
    `press(tab('Folder views', 'Files')); await wait(400); tab('Folder views', 'Files').focus();`,
  );
  await key(send, 'Tab');
  const tabbedOut = await focusedTab();
  await key(send, 'Tab', { shift: true });
  const tabbedIn = await focusedTab();
  await key(send, 'ArrowRight');
  const right = await focusedTab();
  await key(send, 'ArrowRight');
  await key(send, 'ArrowRight');
  const wrapped = await focusedTab();
  await key(send, 'ArrowLeft');
  await key(send, 'Enter');
  const entered = await focusedTab();
  await key(send, 'ArrowLeft');
  await key(send, ' ');
  const spaced = await focusedTab();
  await run(`press(tab('Folder views', 'Files')); await wait(400); document.activeElement.blur();`);
  check(
    tabbedOut.strip === 'Pill views' &&
      tabbedIn.strip === 'Folder views' &&
      tabbedIn.name === 'Files',
    `tabs: Tab leaves the strip from a tab and Shift+Tab comes back to the selected one (${JSON.stringify({ tabbedOut, tabbedIn })})`,
  );
  check(
    right.name === 'History' &&
      right.selected === 'Files' &&
      wrapped.name === 'Files' &&
      entered.name === 'Agent' &&
      entered.selected === 'Agent' &&
      spaced.name === 'History' &&
      spaced.selected === 'History',
    `tabs: arrow keys move focus without selecting and wrap; Enter and Space select (${JSON.stringify({ right, wrapped, entered, spaced })})`,
  );

  const close = await run(`
    const section = [...document.querySelectorAll('section')].find((s) => s.querySelector('h2')?.innerText === 'PillTab');
    const strip = section.querySelector('[role=tab]').parentElement;
    const NAMES = ['App.tsx', 'index.css', 'README.md'];
    const pills = () => [...strip.querySelectorAll('[role=tab]')];
    const active = () => nameOf(pills().find((t) => t.getAttribute('aria-selected') === 'true'), NAMES);
    const start = pills().map((t) => nameOf(t, NAMES));
    press(named(pills(), 'README.md'), { button: 1 });
    await wait(200);
    const afterMiddle = pills().map((t) => nameOf(t, NAMES));
    press(strip.querySelector('[aria-label="Close index.css"]'));
    await wait(200);
    return { start, afterMiddle, afterX: pills().map((t) => nameOf(t, NAMES)), active: active() };
  `);
  check(
    close.afterMiddle.join() === 'App.tsx,index.css' &&
      close.afterX.join() === 'App.tsx' &&
      close.active === 'App.tsx',
    `tabs: a middle click closes a closable tab, and its × closes it without selecting it (${JSON.stringify(close)})`,
  );
}

/**
 * The task sidebar's view tabs, with a file open (expanded): Esc closes the
 * editor (narrow), the open folder shows on Files, then a single click on the active view does nothing, a
 * double click toggles narrow ⇄ expanded, and a sideways swipe steps views.
 */
export async function taskSidebarTabChecks({ inPage, check }) {
  const r = await inPageWith(
    inPage,
    `
    const label = 'Task sidebar view';
    const width = () => Math.round(document.querySelector('[data-testid=changes]').getBoundingClientRect().width);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
    for (let i = 0; i < 40 && document.querySelector('.monaco-editor'); i++) await wait(100);
    await wait(1500);
    const narrow = width();
    const ind = indicator(label);
    const shown = { ind: box(ind), tab: box(tab(label, 'Files')), visible: getComputedStyle(ind).visibility };
    press(tab(label, 'Files'));
    await wait(1200);
    const clicked = width();
    doubleClick(tab(label, 'Files'));
    await wait(1500);
    const expanded = width();
    doubleClick(tab(label, 'Files'));
    await wait(1500);
    const back = width();
    await swipe(group(label), 60);
    const swiped = selected(label);
    await swipe(group(label), -60);
    await wait(800);
    return { narrow, shown, clicked, expanded, back, swiped, after: selected(label) };
  `,
  );
  check(
    r.shown.visible === 'visible' && r.shown.ind.every((n, i) => Math.abs(n - r.shown.tab[i]) <= 1),
    `task sidebar: narrow after the editor closes, the open folder shows on Files (${JSON.stringify(r.shown)})`,
  );
  check(
    r.clicked === r.narrow,
    `task sidebar: a single click on the active view does nothing (${r.narrow} → ${r.clicked}px)`,
  );
  check(
    r.expanded > r.narrow + 100 && r.back === r.narrow,
    `task sidebar: a double click on the active view toggles narrow ⇄ expanded (${r.narrow} → ${r.expanded} → ${r.back}px)`,
  );
  check(
    r.swiped === 'History' && r.after === 'Files',
    `task sidebar: a sideways swipe over the tabs steps views (${JSON.stringify(r)})`,
  );
}
