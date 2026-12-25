// Segmented and the tab strips' interactive behaviour, which the Node tests
// cannot reach (no DOM there): cdp.mjs calls these with its page helpers. The
// gallery's "Segmented · ViewTabs" section holds a "Changes filter" row at
// 320px (Changed 4, All files, Staged 12, Stash: off, "Nothing stashed") and a
// "Rail filter" copy at 56px, and the views Files 3, History, Agent as
// "Folder views" and "Pill views" (one value), counting reselects in
// [data-gallery-reselected]; its "PillTab" section holds closable tabs, and
// its "MovableSlot" section a strip that a "Move strip" button moves between
// two slots. The app's own strips (editor, terminals) are checked on the
// fixture's first task.
//
// A press is the pointer and mouse events a real one fires, in order, so a
// control that acts on press and one that acts on click both see it.

/** In the page: the helpers the checks below run with, by aria-label. */
const PAGE_HELPERS = `
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
  // Poll ok() for up to 4s; its last answer.
  const until = async (ok) => {
    for (let i = 0; i < 40 && !ok(); i++) await wait(100);
    return ok();
  };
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
  const rightClick = (el) => {
    const b = el.getBoundingClientRect();
    const o = { bubbles: true, cancelable: true, composed: true, button: 2, clientX: b.left + 4, clientY: b.top + 4, pointerType: 'mouse', isPrimary: true, view: window };
    el.dispatchEvent(new PointerEvent('pointerdown', { ...o, buttons: 2 }));
    el.dispatchEvent(new MouseEvent('mousedown', { ...o, buttons: 2 }));
    el.dispatchEvent(new PointerEvent('pointerup', o));
    el.dispatchEvent(new MouseEvent('mouseup', o));
    el.dispatchEvent(new MouseEvent('contextmenu', o));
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
  // The Files row's "All files" switch, set to on.
  const allFiles = (on) => {
    const s = [...document.querySelectorAll('[role=switch]')].find((el) => el.closest('label')?.textContent.includes('All files'));
    if (s && (s.getAttribute('aria-checked') === 'true') !== on) s.click();
  };
  const reselected = () => Number(document.querySelector('[data-gallery-reselected]').dataset.galleryReselected);
  const box = (el) => {
    const b = el.getBoundingClientRect();
    return [b.left, b.top, b.width, b.height].map((n) => Math.round(n));
  };
  // A strip's sliding surface: its first child (TabIndicator).
  const indicator = (label) => group(label).firstElementChild;
  const near = (a, b, px = 1) => a.every((n, i) => Math.abs(n - b[i]) <= px);
  // Whether a strip's surface shows on tab t: visible, on its box.
  const covers = (ind, t) => {
    const at = { ind: box(ind), tab: t ? box(t) : null, shown: getComputedStyle(ind).visibility };
    return { ...at, ok: at.shown === 'visible' && !!at.tab && near(at.ind, at.tab) };
  };
`;

/** Run `body` (an async function's body, with the helpers in scope) in the page. */
const inPageWith = (inPage, body) => inPage(`async () => { ${PAGE_HELPERS} ${body} }`);

const KEYS = {
  Tab: { code: 'Tab', keyCode: 9 },
  ArrowLeft: { code: 'ArrowLeft', keyCode: 37 },
  ArrowRight: { code: 'ArrowRight', keyCode: 39 },
  Enter: { code: 'Enter', keyCode: 13, text: '\r' },
  ' ': { code: 'Space', keyCode: 32, text: ' ' },
  Delete: { code: 'Delete', keyCode: 46 },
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

/** `(...names)`: press those keys in turn, then report `focused()`. */
const pressing =
  (send, focused) =>
  async (...names) => {
    for (const name of names) await key(send, name);
    return focused();
  };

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
  const after = pressing(send, focused);
  await run(
    `press(radio('Changes filter', 'Changed')); radio('Changes filter', 'Changed').focus();`,
  );
  const tabbedOut = await after('Tab');
  await key(send, 'Tab', { shift: true });
  const tabbedIn = await focused();
  const right = await after('ArrowRight');
  const wrapped = await after('ArrowLeft', 'ArrowLeft');
  const spaced = await after('ArrowLeft', ' ');
  const offSpaced = await after('ArrowRight', ' ');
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
    for (const label of ['Folder views', 'Pill views']) out[label] = covers(indicator(label), tab(label, 'History'));
    return out;
  `);
  check(
    basics.folder === 'History' && basics.pill === 'History' && basics.reselects === 0,
    `tabs: a click selects its view, and is no reselect (${JSON.stringify(basics)})`,
  );
  for (const label of ['Folder views', 'Pill views']) {
    const b = basics[label];
    check(b.ok, `tabs: ${label}: the indicator box equals the active tab's (${b.ind} vs ${b.tab})`);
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
      return { running: indicator(label).getAnimations().length, ...covers(indicator(label), tab(label, 'Agent')) };
    `);
    check(
      jump.running === 0 && jump.ok,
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
  const after = pressing(send, focusedTab);
  await run(
    `press(tab('Folder views', 'Files')); await wait(400); tab('Folder views', 'Files').focus();`,
  );
  const tabbedOut = await after('Tab');
  await key(send, 'Tab', { shift: true });
  const tabbedIn = await focusedTab();
  const right = await after('ArrowRight');
  const wrapped = await after('ArrowRight', 'ArrowRight');
  const entered = await after('ArrowLeft', 'Enter');
  const spaced = await after('ArrowLeft', ' ');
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

  // Moved and rendered again in one commit: the surface placed while the
  // strip was out, and no resize follows (both slots are one width).
  const moved = await run(`
    const label = 'Moved strip';
    const button = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Move strip');
    const before = covers(indicator(label), tab(label, 'dev'));
    // React commits a click's update in a microtask: past it, then one frame.
    const moveAndLook = async () => {
      button.click();
      await wait(0);
      await frame();
      return covers(indicator(label), tab(label, 'dev'));
    };
    const after = await moveAndLook();
    const back = await moveAndLook();
    return { before, after, back };
  `);
  check(
    moved.before.ok && moved.after.ok && moved.back.ok,
    `tabs: a strip moved between MovableSlots shows its indicator the next frame (${JSON.stringify(moved)})`,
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
    // A loaded machine stretches the move past any fixed wait: over once the width holds for half a second.
    const moved = async () => {
      await wait(1000);
      for (let i = 0, held = 0, was = width(); i < 80 && held < 5; i++) {
        await wait(100);
        held = width() === was ? held + 1 : 0;
        was = width();
      }
    };
    // The DOM click that opened the file left the focus in the agent terminal,
    // which keeps Escape for Claude Code; a person's click takes it to the row.
    document.activeElement?.blur();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
    for (let i = 0; i < 40 && document.querySelector('.monaco-editor'); i++) await wait(100);
    await wait(1500);
    const narrow = width();
    const shown = covers(indicator(label), tab(label, 'Files'));
    press(tab(label, 'Files'));
    await wait(1200);
    const clicked = width();
    doubleClick(tab(label, 'Files'));
    await moved();
    const expanded = width();
    doubleClick(tab(label, 'Files'));
    await moved();
    const back = width();
    await swipe(group(label), 60);
    const swiped = selected(label);
    await swipe(group(label), -60);
    await wait(800);
    return { narrow, shown, clicked, expanded, back, swiped, after: selected(label) };
  `,
  );
  check(
    r.shown.ok,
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

/**
 * The editor's tab strip, from narrow Files with no file open: a click on a
 * file previews it and a double click on its tab keeps it open; a right click
 * on a tab that isn't the active one opens its menu and leaves the selection;
 * Delete closes the focused tab and keeps focus in the strip.
 */
export async function editorTabChecks({ inPage, check, send }) {
  const run = (body) => inPageWith(inPage, body);
  const r = await run(`
    const label = 'Open files';
    // Every file, not only the changed one.
    allFiles(true);
    await until(() => document.querySelector('[role=treeitem][data-key$=":f:README.md"]'));
    const text = /\\.(ts|md)$/;
    const rows = [...document.querySelectorAll('[role=treeitem][data-key*=":f:"]')].filter((row) => text.test(row.dataset.key));
    const paths = [...new Set(rows.map((row) => row.dataset.key.replace(/^.*:f:/, '')))].slice(0, 2);
    if (paths.length < 2) return { paths };
    const rowOf = (path) => document.querySelector('[role=treeitem][data-key$=":f:' + path + '"]');
    const names = paths.map((p) => p.slice(p.lastIndexOf('/') + 1));
    const editorTab = (name) => group(label) && tab(label, name);
    // From no tabs: one an earlier check left open is no preview.
    rowOf(paths[0]).click();
    await until(() => group(label));
    for (const t of tabs(label)) {
      press(t.querySelector('[aria-label^="Close"]'));
      await wait(300);
    }
    // The last tab's close closes the editor, and the list moves back to the
    // narrow column: its rows are gone for a moment on the way.
    await until(() => !group(label));
    await until(() => rowOf(paths[0]));
    if (!rowOf(paths[0])) return { paths, lost: [...document.querySelectorAll('[role=treeitem]')].map((row) => row.dataset.key) };
    rowOf(paths[0]).click();
    await until(() => editorTab(names[0]));
    const previewed = editorTab(names[0])?.getAttribute('aria-description') ?? null;
    doubleClick(editorTab(names[0]));
    await wait(200);
    const kept = editorTab(names[0])?.getAttribute('aria-description') ?? null;
    rowOf(paths[1]).click();
    await until(() => selected(label, names) === names[1]);
    const both = tabs(label).map((t) => nameOf(t, names));
    rightClick(editorTab(names[0]));
    await until(() => document.querySelector('[role=menu]'));
    const menu = document.querySelector('[role=menu]')?.textContent ?? null;
    const afterMenu = selected(label, names);
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerType: 'mouse' }));
    await until(() => !document.querySelector('[role=menu]'));
    return { paths, names, previewed, kept, both, menu, afterMenu, menuClosed: !document.querySelector('[role=menu]') };
  `);
  if (!check(r.paths.length === 2, `editor tabs: two text files to open (${r.paths})`)) return;
  check(
    r.previewed?.endsWith('(preview)') && r.kept === r.paths[0],
    `editor tabs: a click previews a file and a double click on its tab keeps it open (${r.previewed} → ${r.kept})`,
  );
  check(
    r.both.join() === r.names.join() &&
      r.menu?.includes('Keep open') &&
      r.afterMenu === r.names[1] &&
      r.menuClosed,
    `editor tabs: a right click on an inactive tab opens its menu without selecting it (${JSON.stringify(r)})`,
  );

  // Once the editor has settled (it takes focus as a file opens).
  const focusedFirst = await run(`
    await wait(800);
    const t = tab('Open files', ${JSON.stringify(r.names[1])});
    t.focus();
    return document.activeElement === t;
  `);
  await key(send, 'Delete');
  const closed = await run(`
    const label = 'Open files';
    const names = ${JSON.stringify(r.names)};
    await wait(300);
    const left = group(label) ? tabs(label).map((t) => nameOf(t, names)) : [];
    const focus = nameOf(document.activeElement?.closest('[role=tablist][aria-label="' + label + '"] [role=tab]'), names);
    return { left, focus };
  `);
  await key(send, 'Delete');
  const none = await run(`
    await wait(300);
    allFiles(false);
    return group('Open files') ? tabs('Open files').length : 0;
  `);
  check(
    focusedFirst && closed.left.join() === r.names[0] && closed.focus === r.names[0] && none === 0,
    `editor tabs: Delete closes the focused tab and focus moves to its neighbour (${JSON.stringify({ focusedFirst, ...closed, none })})`,
  );
}

/**
 * The terminal drawer's strip, held narrow with shells added until some
 * overflow: the tablist holds only tabs; picking from the overflow selects
 * that tab (shown in the strip, under the indicator), and so does selecting
 * one under an open menu; the arrows walk the tabs; Delete closes the shells again.
 */
export async function terminalTabChecks({ inPage, check, send }) {
  const run = (body) => inPageWith(inPage, body);
  const label = 'Terminals';
  const setup = await run(`
    const label = ${JSON.stringify(label)};
    // Collapsed: its bar expands it.
    if (!group(label)) [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Terminal')?.click();
    if (!(await until(() => group(label)))) return { strip: false };
    const strip = group(label).parentElement;
    const ids = () => tabs(label).map((t) => t.dataset.tabId);
    const start = ids();
    strip.style.width = '280px';
    const chip = () => strip.querySelector('[aria-label$="more terminals"]');
    for (let i = 0; i < 8 && !chip(); i++) {
      const n = ids().length;
      press(strip.querySelector('[aria-label="New terminal or wizard"]'));
      await until(() => document.querySelector('[role=menu]'));
      [...document.querySelectorAll('[role=menuitem]')].find((m) => m.textContent.trim() === 'Terminal')?.click();
      await until(() => ids().length > n || chip());
      await wait(300);
    }
    // Interactive elements in the tablist that aren't (inside) a tab.
    // (Not the measuring copies', out of sight and out of the tree.)
    const strays = [...group(label).querySelectorAll('button, [role=button], [aria-haspopup]')].filter((b) => !b.closest('[role=tab], [aria-hidden]')).length;
    return { strip: true, start, strays, chip: !!chip(), all: [...new Set([...strip.querySelectorAll('[data-tab-id]')].map((t) => t.dataset.tabId))] };
  `);
  if (!check(setup.strip, 'terminal tabs: the drawer shows its strip')) return;
  check(
    setup.strays === 0,
    `terminal tabs: the tablist holds only tabs (${setup.strays} other controls)`,
  );
  if (check(setup.chip, `terminal tabs: a narrow strip overflows (${setup.all.length} tabs)`)) {
    const picked = await run(`
      const label = ${JSON.stringify(label)};
      const strip = group(label).parentElement;
      press(strip.querySelector('[aria-label$="more terminals"]'));
      await until(() => document.querySelector('[role=menuitem]'));
      const item = document.querySelector('[role=menuitem]');
      const name = item?.textContent.trim() ?? null;
      item?.click();
      const current = () => tabs(label).find((t) => t.getAttribute('aria-selected') === 'true');
      // The strip scrolls the tab in and the indicator moves to it over time.
      await until(() => current()?.innerText.trim() === name && covers(strip.firstElementChild, current()).ok);
      const now = current();
      return { name, selected: now?.innerText.trim() ?? null, ...covers(strip.firstElementChild, now) };
    `);
    check(
      picked.name && picked.selected === picked.name && picked.ok,
      `terminal tabs: picking from the overflow selects that tab, in the strip under the indicator (${JSON.stringify(picked)})`,
    );
    // An open menu marks the page aria-hidden, which the indicator must not
    // mind. Selected without a pointerdown, which closes the menu.
    const underMenu = await run(`
      const label = ${JSON.stringify(label)};
      const strip = group(label).parentElement;
      const menu = () => document.querySelector('[role=menu]');
      const at = (t) => covers(strip.firstElementChild, t);
      press(strip.querySelector('[aria-label="New terminal or wizard"]'));
      await until(menu);
      const hidden = !!strip.parentElement.closest('[aria-hidden=true]');
      const id = tabs(label).find((t) => t.getAttribute('aria-selected') !== 'true')?.dataset.tabId;
      const next = () => tabs(label).find((t) => t.dataset.tabId === id);
      next()?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
      next()?.click();
      await until(() => next()?.getAttribute('aria-selected') === 'true' && at(next()).ok);
      const out = { hidden, open: !!menu(), selected: next()?.getAttribute('aria-selected') ?? null, ...at(next()) };
      document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await until(() => !menu());
      return out;
    `);
    check(
      underMenu.hidden && underMenu.open && underMenu.selected === 'true' && underMenu.ok,
      `terminal tabs: a tab selected while a menu is open is under the indicator (${JSON.stringify(underMenu)})`,
    );
    // The track (`overflow-hidden`, not positioned) squeezed under one tab's
    // least width, so even the one it keeps overflows, then scrolled with no
    // render, as focus scrolls it.
    const scrolled = await run(`
      const label = ${JSON.stringify(label)};
      const strip = group(label).parentElement;
      const track = [...group(label).children].find((c) => !c.hasAttribute('aria-hidden'));
      track.style.maxWidth = '24px';
      await wait(300);
      track.scrollLeft = track.scrollWidth;
      await frame();
      await frame();
      const now = tabs(label).find((t) => t.getAttribute('aria-selected') === 'true' && !t.closest('[aria-hidden]'));
      const at = { scroll: track.scrollLeft, ...covers(strip.firstElementChild, now) };
      track.scrollLeft = 0;
      track.style.maxWidth = '';
      await wait(300);
      return at;
    `);
    check(
      scrolled.scroll > 0 && scrolled.ok,
      `terminal tabs: the indicator follows its tab when the track scrolls (${JSON.stringify(scrolled)})`,
    );
  }

  const focused = () =>
    run(`
      const all = tabs(${JSON.stringify(label)});
      return { at: all.indexOf(document.activeElement), selected: all.findIndex((t) => t.getAttribute('aria-selected') === 'true'), count: all.length };
    `);
  const after = pressing(send, focused);
  await run(
    `tabs(${JSON.stringify(label)}).find((t) => t.getAttribute('aria-selected') === 'true').focus();`,
  );
  const from = await focused();
  const right = await after('ArrowRight');
  const left = await after('ArrowLeft');
  check(
    from.at === from.selected &&
      right.at === (from.at + 1) % from.count &&
      right.selected === from.selected &&
      left.at === from.at,
    `terminal tabs: the arrows walk the tabs without selecting (${JSON.stringify({ from, right, left })})`,
  );

  // At its own width again, all in the strip; close the added shells with
  // Delete, each focused in turn (none closes unless it has focus).
  await run(`group(${JSON.stringify(label)}).parentElement.style.width = ''; await wait(300);`);
  const added = setup.all.filter((id) => !setup.start.includes(id));
  let kept = true;
  for (const id of added) {
    const on = await run(`
      const t = group(${JSON.stringify(label)}).querySelector('[role=tab][data-tab-id="${id}"]');
      t?.focus();
      return !!t && document.activeElement === t;
    `);
    if (!on) {
      kept = false;
      continue;
    }
    await key(send, 'Delete');
    const focus = await run(`
      await wait(400);
      return document.activeElement?.closest('[role=tablist]')?.getAttribute('aria-label') ?? null;
    `);
    kept &&= focus === label;
  }
  const end = await run(`
    const strip = group(${JSON.stringify(label)}).parentElement;
    return { ids: [...new Set([...strip.querySelectorAll('[data-tab-id]')].map((t) => t.dataset.tabId))], chip: !!strip.querySelector('[aria-label$="more terminals"]') };
  `);
  check(
    end.ids.join() === setup.start.join() && !end.chip && kept,
    `terminal tabs: Delete closes each focused shell and focus stays in the strip (${JSON.stringify({ end, start: setup.start, kept })})`,
  );
}
