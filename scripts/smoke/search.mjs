// The task sidebar's search boxes as a person uses them, which the Node tests
// cannot drive: each folds to a search icon in its view's top row; ⌘F (Ctrl+F)
// in Files' list unfolds its box and focuses it; typing lists the hits as the
// tree's own rows, the tree hidden under them; ↓ goes to the first hit and
// Enter opens it in the editor; a word in a file's text lists the file under
// "In files" with its line, and Enter there opens the editor on that line; a
// glob lists the paths it matches, and "Files to include" keeps the search to
// its globs; Escape in the box clears it, the tree back with its folders and
// its scroll, and on an empty box folds it. History's and Agent's boxes
// unfold from their icons. cdp.mjs calls this on Files, on the fixture's
// first task, with a file open.

import { memoryStackChecks } from './memoryStack.mjs';

const META = 4;
const CTRL = 2;
const MOD = process.platform === 'darwin' ? META : CTRL;

const key = (name, code, vk, modifiers = 0) => ({
  key: name,
  code,
  windowsVirtualKeyCode: vk,
  modifiers,
});
const FIND = key('f', 'KeyF', 70, MOD);
const DOWN = key('ArrowDown', 'ArrowDown', 40);
const ENTER = { ...key('Enter', 'Enter', 13), text: '\r' };
const ESCAPE = key('Escape', 'Escape', 27);

export async function searchChecks({ inPage, check, send }) {
  const run = (body) =>
    inPage(`async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const until = async (ok) => {
      for (let i = 0; i < 50 && !ok(); i++) await wait(100);
      return ok();
    };
    const list = () => document.querySelector('[data-pane=list]');
    const field = (name) => list()?.querySelector('input[aria-label="' + name + '"]');
    // The fold round a search box: Radix's content in a collapse-grid.
    const unfolded = (name) => field(name)?.closest('.collapse-grid > [data-state]')?.dataset.state === 'open';
    const toggle = (name) => list()?.querySelector('button[aria-label="' + name + '"]');
    /** Unfolds a box from its view's icon, as a click does, and waits for it in focus. */
    const openSearch = async (name) => {
      await until(() => toggle(name));
      // Left unfolded (Agent's box stays open across its panes), it is focused as a click would.
      if (unfolded(name)) field(name)?.focus();
      else toggle(name)?.click();
      await until(() => document.activeElement === field(name));
      return document.activeElement === field(name);
    };
    const hits = () => [...(list()?.querySelectorAll('[role=tree][aria-label="Search results"] [role=treeitem]') ?? [])];
    const tree = () => [...(list()?.querySelectorAll('[role=tree]') ?? [])].find((t) => t.getAttribute('aria-label') !== 'Search results');
    const tabs = () => [...(document.querySelector('[role=tablist][aria-label="Open files"]')?.querySelectorAll('[role=tab]') ?? [])].map((t) => t.getAttribute('aria-description'));
    const allFiles = (on) => {
      const s = [...document.querySelectorAll('[role=switch]')].find((el) => el.closest('label')?.textContent.includes('All files'));
      if (s && (s.getAttribute('aria-checked') === 'true') !== on) s.click();
    };
    ${body}
  }`);
  const press = async (k) => {
    await send('Input.dispatchKeyEvent', { type: k.text ? 'keyDown' : 'rawKeyDown', ...k });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...k });
  };
  const type = (text) => send('Input.insertText', { text });

  // A row of the tree focused, its `many` folder open and scrolled down, so
  // the tree's scroll has something to keep.
  const start = await run(`
    allFiles(true);
    const many = () => tree()?.querySelector('[role=treeitem][data-key$=":d:many"]');
    if (!(await until(() => many()))) return { tree: false };
    if (many().getAttribute('aria-expanded') !== 'true') many().click();
    await until(() => tree().querySelector('[data-key$="many/file-30.md"]'));
    tree().scrollTop = 240;
    await wait(300);
    tree().querySelector('[data-key$="many/file-30.md"]')?.focus();
    await wait(100);
    return { tree: true, scroll: tree().scrollTop, inList: list().contains(document.activeElement) };
  `);
  if (
    !check(start.tree && start.inList, `search: Files' tree holds focus (${JSON.stringify(start)})`)
  )
    return;

  const folded = await run(
    `return { box: !!field('Search files'), unfolded: unfolded('Search files'), toggle: !!toggle('Search files') };`,
  );
  check(
    folded.box && !folded.unfolded && folded.toggle,
    `search: Files' box starts folded to the icon in its top row (${JSON.stringify(folded)})`,
  );

  await press(FIND);
  const focused = await run(
    `await wait(200); return document.activeElement === field('Search files') && unfolded('Search files');`,
  );
  check(focused, 'search: ⌘F in the list unfolds Files’ search box and focuses it');
  if (!focused) return;

  await type('util');
  const found = await run(`
    await until(() => hits().some((h) => h.dataset.key.endsWith(':f:src/util.ts')));
    return {
      hits: hits().map((h) => h.dataset.key),
      marked: hits()[0]?.querySelector('mark')?.textContent ?? null,
      treeHidden: !tree()?.checkVisibility(),
      count: field('Search files').closest('.h-9')?.querySelector('[aria-live]')?.textContent ?? null,
    };
  `);
  check(
    found.hits.some((k) => k.endsWith(':f:src/util.ts')) && found.marked && found.treeHidden,
    `search: typing lists a name hit, its letters marked, the tree hidden (${JSON.stringify(found)})`,
  );

  await press(DOWN);
  const onHit = await run(`await wait(200); return document.activeElement?.dataset?.key ?? null;`);
  check(
    onHit === found.hits[0],
    `search: ↓ in the box goes to the first hit (${onHit} vs ${found.hits[0]})`,
  );
  const target = found.hits[0]?.replace(/^names:f:/, '');
  await press(ENTER);
  const opened = await run(`
    // From the narrow sidebar the editor opens first, and focus lands once it has.
    const inEditor = () => !!document.activeElement?.closest('[data-pane^="editor:"]');
    await until(() => tabs().includes(${JSON.stringify(target)}) && inEditor());
    return { tabs: tabs(), editor: inEditor() };
  `);
  check(
    opened.tabs.includes(target) && opened.editor,
    `search: Enter on a hit opens it in the editor and goes in (${JSON.stringify(opened)})`,
  );

  // A word in one file's text: its line, under the file, opens the editor there.
  await run(`const f = field('Search files'); f.focus(); f.select();`);
  await type('smoketoken');
  const inText = await run(`
    const line = () => hits().find((h) => h.dataset.key === 'text:l:docs/search.txt:3');
    await until(() => line());
    line()?.focus();
    return {
      hits: hits().map((h) => h.dataset.key),
      marked: line()?.querySelector('mark')?.textContent ?? null,
      focused: document.activeElement === line(),
    };
  `);
  check(
    inText.hits.includes('text:f:docs/search.txt') &&
      inText.marked === 'smoketoken' &&
      inText.focused,
    `search: a word in a file's text lists the file and its line, marked (${JSON.stringify(inText)})`,
  );
  await press(ENTER);
  const atLine = await run(`
    await until(() => tabs().includes('docs/search.txt') && document.querySelector('[data-pane^="editor:"] .monaco-editor:not(.original-in-monaco-diff-editor) .active-line-number')?.textContent.trim() === '3');
    return {
      tabs: tabs(),
      line: document.querySelector('[data-pane^="editor:"] .monaco-editor:not(.original-in-monaco-diff-editor) .active-line-number')?.textContent.trim() ?? null,
      editor: !!document.activeElement?.closest('[data-pane^="editor:"]'),
    };
  `);
  check(
    atLine.tabs.includes('docs/search.txt') && atLine.line === '3' && atLine.editor,
    `search: Enter on a line opens its file on that line (${JSON.stringify(atLine)})`,
  );

  // Back in the box: Escape clears it, and the tree is back as it was.
  await run(`field('Search files')?.focus();`);
  await press(ESCAPE);
  const cleared = await run(`
    await until(() => tree()?.checkVisibility());
    await wait(200);
    return {
      value: field('Search files')?.value ?? null,
      hits: hits().length,
      // Scrolled into the open many folder, as it was left: its files show.
      inMany: tree()?.querySelectorAll('[role=treeitem][data-key*=":f:many/"]').length ?? 0,
      scroll: tree()?.scrollTop ?? null,
    };
  `);
  check(
    cleared.value === '' && cleared.hits === 0 && cleared.inMany > 0,
    `search: Escape clears the box and the tree is back with its folders (${JSON.stringify(cleared)})`,
  );
  check(
    cleared.scroll === start.scroll,
    `search: the tree keeps its scroll through a search (${start.scroll} → ${cleared.scroll})`,
  );

  await globChecks({ run, type, press, check });

  await historyChecks({ run, type, press, check });
  await agentChecks({ run, type, press, check }, { inPage, check, send });

  // As the walk's next groups expect it: narrow on Files' changes, no tabs
  // open (the last tab's close closes the editor).
  await run(`
    (${PRESS_TAB})('Files');
    await until(() => field('Search files'));
    allFiles(false);
    const strip = () => document.querySelector('[role=tablist][aria-label="Open files"]');
    for (let i = 0; i < 10 && strip(); i++) {
      strip().querySelector('[role=tab] [aria-label^="Close"]')?.click();
      await wait(300);
    }
    await until(() => !strip());
  `);
}

/** A glob lists the paths it matches; "Files to include" keeps the search to its globs; Escape folds an empty box. */
async function globChecks({ run, type, press, check }) {
  await run(`const f = field('Search files'); f.focus(); f.select();`);
  await type('*.txt');
  const glob = await run(`
    await until(() => hits().some((h) => h.dataset.key === 'names:f:docs/search.txt'));
    await wait(300);
    return hits().map((h) => h.dataset.key);
  `);
  check(
    glob.includes('names:f:docs/search.txt') &&
      glob.every((k) => k.startsWith('names:') && k.endsWith('.txt')),
    `search: a glob lists the paths it matches, and no text (${JSON.stringify(glob)})`,
  );

  // Files to include: a folder keeps the names and the text to it.
  await run(`toggle('Files to include')?.click();`);
  const filterFocused = await run(
    `await wait(200); return document.activeElement === field('Files to include');`,
  );
  check(filterFocused, 'search: the filter toggle unfolds "Files to include" and focuses it');
  await type('src');
  await run(`const f = field('Search files'); f.focus(); f.select();`);
  await type('util');
  const kept = await run(`
    await until(() => hits().some((h) => h.dataset.key === 'names:f:src/util.ts'));
    await wait(500);
    return hits().map((h) => h.dataset.key);
  `);
  check(
    kept.includes('names:f:src/util.ts') && kept.every((k) => /^(names|text):[fl]:src\//.test(k)),
    `search: "Files to include" keeps the hits to its folder (${JSON.stringify(kept)})`,
  );

  // The search icon folds it all away, cleared.
  await run(`toggle('Search files')?.click();`);
  const closed = await run(`
    await wait(500);
    return {
      unfolded: unfolded('Search files'),
      query: field('Search files')?.value ?? null,
      include: field('Files to include')?.value ?? null,
      hits: hits().length,
    };
  `);
  check(
    !closed.unfolded && closed.query === '' && closed.include === '' && closed.hits === 0,
    `search: the icon folds the box away, query and filter cleared (${JSON.stringify(closed)})`,
  );

  // Unfolded again, the search comes alone: the filter folded with it.
  const alone = await run(
    `const ok = await openSearch('Search files'); await wait(500); return { ok, filter: unfolded('Files to include') };`,
  );
  check(
    alone.ok && !alone.filter,
    `search: the box unfolds again without the filter it folded with (${JSON.stringify(alone)})`,
  );

  // Escape on an empty box folds it, back to the list.
  await press(ESCAPE);
  const escaped = await run(`
    await wait(500);
    return { unfolded: unfolded('Search files'), inList: list().contains(document.activeElement) && document.activeElement !== field('Search files') };
  `);
  check(
    !escaped.unfolded && escaped.inList,
    `search: Escape on an empty box folds it, focus back in the list (${JSON.stringify(escaped)})`,
  );
}

/** History keeps the commits whose message matches, the rest left out. */
async function historyChecks({ run, type, press, check }) {
  const shown = await run(`
    (${PRESS_TAB})('History');
    const opened = await openSearch('Search commits');
    return { field: opened, rows: list()?.querySelectorAll('[role=treeitem][data-key^="c:"]').length ?? 0 };
  `);
  if (
    !check(
      shown.field && shown.rows > 1,
      `search: History shows its box over its commits (${JSON.stringify(shown)})`,
    )
  )
    return;
  await type('note 2');
  const filtered = await run(`
    const rows = () => [...list().querySelectorAll('[role=treeitem][data-key^="c:"]')].map((r) => r.innerText);
    await until(() => rows().length === 1);
    await wait(400);
    return { rows: rows(), marked: list().querySelector('[role=treeitem] mark')?.textContent ?? null };
  `);
  check(
    filtered.rows.length === 1 &&
      /Add note 2/.test(filtered.rows[0]) &&
      filtered.marked === 'note 2',
    `search: History keeps the commit whose message matches, marked (${JSON.stringify(filtered)})`,
  );
  // A word only in a commit's diff: found by the slower search, said why.
  await run(`const f = field('Search commits'); f.focus(); f.select();`);
  await type('answer');
  const inChanges = await run(`
    const rows = () => [...list().querySelectorAll('[role=treeitem][data-key^="c:"]')].map((r) => r.innerText);
    await until(() => rows().some((r) => /Initial commit/.test(r) && /in changes/.test(r)));
    return rows();
  `);
  check(
    inChanges.some((r) => /Initial commit/.test(r) && /in changes/.test(r)),
    `search: History finds a commit by a word in its changes, and says so (${JSON.stringify(inChanges)})`,
  );
  await press(ESCAPE);
  const back = await run(`
    await until(() => list().querySelectorAll('[role=treeitem][data-key^="c:"]').length > 1);
    return field('Search commits')?.value ?? null;
  `);
  check(back === '', `search: Escape in History's box clears it, its commits back (${back})`);
}

/** Shows a view's tab by pressing it (Radix's tabs pick on the press, not the click). */
const PRESS_TAB = `(name) => {
  const tab = [...document.querySelectorAll('[role=tab]')].find((t) => t.innerText.trim().startsWith(name));
  const o = { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse', isPrimary: true };
  tab?.dispatchEvent(new PointerEvent('pointerdown', { ...o, buttons: 1 }));
  tab?.dispatchEvent(new MouseEvent('mousedown', { ...o, buttons: 1 }));
  tab?.dispatchEvent(new MouseEvent('click', o));
  return !!tab;
}`;

/** Agent's scratchpad finds a word in its files' text, under "In files". */
async function agentChecks({ run, type, press, check }, ctx) {
  const shown = await run(`
    (${PRESS_TAB})('Agent');
    return await openSearch('Search scratchpad');
  `);
  if (!check(shown, 'search: Agent shows a box over its scratchpad')) return;
  await type('scratchtoken');
  const found = await run(`
    await until(() => hits().some((h) => h.dataset.key === 'text:l:notes/plan.md:2'));
    return hits().map((h) => h.dataset.key);
  `);
  check(
    found.includes('text:l:notes/plan.md:2'),
    `search: the scratchpad's search finds a word in its files (${JSON.stringify(found)})`,
  );
  await press(ESCAPE);
  // Memory: an instruction file's line holding the word.
  const memory = await run(`
    (${PRESS_TAB})('Memory');
    return await openSearch('Search memories');
  `);
  if (!check(memory, 'search: Memory shows its box')) return;
  await type('memorytoken');
  const line = await run(`
    const marked = () => [...list().querySelectorAll('mark')].map((m) => m.textContent);
    await until(() => marked().includes('memorytoken'));
    return { marked: marked(), file: list().innerText.includes('CLAUDE.md') };
  `);
  check(
    line.marked.includes('memorytoken') && line.file,
    `search: Memory finds a word in an instruction file, its line marked (${JSON.stringify(line)})`,
  );
  await press(DOWN);
  const onRow = await run(`await wait(200); return document.activeElement?.dataset?.key ?? null;`);
  check(onRow === 'i:CLAUDE.md', `search: ↓ in Memory's box goes to its first row (${onRow})`);
  await run(`field('Search memories')?.focus();`);
  await press(ESCAPE);
  await press(ESCAPE);
  await run(`await wait(500);`);
  await memoryStackChecks(ctx);
}
