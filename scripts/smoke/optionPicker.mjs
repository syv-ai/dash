// The OptionPicker block's checks (UI plan U6a), which the Node tests cannot
// reach: the open list, the ⓘ tooltips, and focus after a pick. cdp.mjs calls
// these with its page helpers. The gallery holds an "Approval" picker whose
// Reckless is off with a reason; the app's pickers are Settings → Claude's
// Model, Permission mode and Effort, New task's four (Yolo off in the
// fixture's folders) and Task settings' three, whose picks ask to restart.
//
// Keys go to the focused element as DOM events; presses are pointer events on
// the trigger and the row, the path that opens Radix's select without
// focusing its trigger.

/** In the page: the helpers below run with, by the picker's label (the last such: a dialog's portal comes after the page). */
const PAGE_HELPERS = `
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const trigger = (label) => [...document.querySelectorAll('[aria-label="' + label + '"]')].at(-1) ?? null;
  const list = (label) => {
    const id = trigger(label)?.getAttribute('aria-controls');
    return id ? document.getElementById(id) : null;
  };
  const rows = (label) => [...(list(label)?.querySelectorAll('[data-radix-collection-item]') ?? [])];
  const text = (el) => el?.innerText.trim() ?? null;
  const key = (k) =>
    document.activeElement.dispatchEvent(
      new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }),
    );
  const press = (el, type) =>
    el?.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse' }));
  const tipOf = async (info) => {
    info.focus();
    await wait(500);
    return document.getElementById(info.getAttribute('aria-describedby'))?.textContent ?? '';
  };
  /** The row's ⓘ: the nearest "More info" above the trigger. */
  const hint = async (label) => {
    let row = trigger(label);
    while (row && !row.querySelector('[aria-label="More info"]')) row = row.parentElement;
    const said = row ? await tipOf(row.querySelector('[aria-label="More info"]')) : '';
    trigger(label).focus();
    await wait(300);
    return said;
  };
  /** Where the trigger sits against the row's name (the nearest element outside it reading the label). */
  const besideName = (label) => {
    const select = trigger(label);
    let name = null;
    for (let up = select?.parentElement; up && !name; up = up.parentElement)
      name = [...up.querySelectorAll('*')].find(
        (el) =>
          el instanceof HTMLElement && !select.contains(el) && el.children.length === 0 && text(el) === label,
      );
    if (!name) return { name: false };
    const s = select.getBoundingClientRect();
    const n = name.getBoundingClientRect();
    const middle = s.top + s.height / 2;
    return { onLine: middle >= n.top && middle <= n.bottom, after: s.left > n.right };
  };
  const openByKey = async (label) => {
    trigger(label).focus();
    key('Enter');
    await wait(300);
  };
  const highlighted = (label) => text(rows(label).find((r) => r.hasAttribute('data-highlighted')));
  /** Pick the enabled row next to the selected one: below it, else above (a disabled one is passed over). */
  const pickNextByKey = async (label) => {
    await openByKey(label);
    const from = highlighted(label);
    key('ArrowDown');
    await wait(200);
    if (highlighted(label) === from) {
      key('ArrowUp');
      await wait(200);
    }
    key('Enter');
    await wait(500);
  };
  const pickByPointer = async (label, option) => {
    press(trigger(label), 'pointerdown');
    await wait(300);
    press(trigger(label), 'pointerup');
    const row = rows(label).find((r) => text(r) === option);
    press(row, 'pointerdown');
    press(row, 'pointerup');
    await wait(500);
  };
  /** A disabled option's ⓘ and what its tooltip says, the list closed after. */
  const offReason = async (label, option) => {
    await openByKey(label);
    const row = rows(label).find((r) => text(r) === option);
    const info = row?.querySelector('[aria-label="Why it is off"]');
    const said = { disabled: row?.hasAttribute('data-disabled') ?? false, tip: info ? await tipOf(info) : null };
    for (let i = 0; i < 3 && list(label); i++) {
      key('Escape');
      await wait(400);
    }
    return { ...said, closed: !list(label) };
  };
  /** Pick the next option by key: what the trigger and the ⓘ say before and after, and where the focus is. */
  const pickAndRead = async (label) => {
    const before = { shows: text(trigger(label)), hint: await hint(label) };
    await pickNextByKey(label);
    const after = {
      closed: !list(label),
      shows: text(trigger(label)),
      focus: document.activeElement === trigger(label),
      hint: await hint(label),
    };
    return { before, after };
  };
`;

const run = (inPage, body) => inPage(`async () => { ${PAGE_HELPERS} ${body} }`);

/** Each of `labels` picks by key, gives the focus back, and its ⓘ follows the pick. */
async function picks({ inPage, check }, where, labels, { hintFollows = labels } = {}) {
  for (const label of labels) {
    const r = await run(inPage, `return pickAndRead(${JSON.stringify(label)});`);
    const picked = r.after.closed && r.after.shows !== r.before.shows && r.after.focus;
    check(
      picked,
      `option picker: ${where}'s ${label} picks and gives focus back (${JSON.stringify(r)})`,
    );
    if (hintFollows.includes(label))
      check(
        r.before.hint && r.after.hint && r.before.hint !== r.after.hint,
        `option picker: ${where}'s ${label} ⓘ follows the pick ("${r.before.hint}" → "${r.after.hint}")`,
      );
    else check(r.after.hint, `option picker: ${where}'s ${label} has its ⓘ ("${r.after.hint}")`);
  }
}

/** In the gallery: the "Approval" picker's ⓘ follows the pick; its disabled option keeps its ⓘ. */
export async function galleryOptionPickerChecks({ inPage, check }) {
  const iconed = await run(
    inPage,
    `
    await openByKey('Approval');
    const seen = rows('Approval').map((row) => {
      const svg = row.querySelector('svg');
      // HTML only: an svg's parts have no innerText.
      const name = [...row.querySelectorAll('*')].find(
        (el) => el instanceof HTMLElement && el.children.length === 0 && text(el) === text(row),
      );
      return { row: text(row), first: Boolean(svg && name && svg.compareDocumentPosition(name) & Node.DOCUMENT_POSITION_FOLLOWING) };
    });
    for (let i = 0; i < 3 && list('Approval'); i++) {
      key('Escape');
      await wait(400);
    }
    return seen;
    `,
  );
  check(
    iconed.length === 3 && iconed.every((r) => r.first),
    `option picker: the gallery's Approval list shows each option's icon before its label (${JSON.stringify(iconed)})`,
  );
  await picks({ inPage, check }, 'the gallery', ['Approval']);
  const off = await run(inPage, `return offReason('Approval', 'Reckless');`);
  check(
    off.disabled && off.tip?.includes('Off in this folder.') && off.closed,
    `option picker: a disabled option keeps its ⓘ (${JSON.stringify(off)})`,
  );
}

/**
 * In the app (at its root, no dialog open): Settings → Claude, New task and
 * Task settings. A Task settings pick asks to restart; cancelling it gives
 * the focus back to the trigger and keeps the value.
 */
export async function appOptionPickerChecks({ inPage, until, check }) {
  const dialogWith = (title) =>
    until(
      (t) => [...document.querySelectorAll('[role=dialog]')].at(-1)?.innerText.includes(t),
      title,
    );
  const closeTop = async (title) => {
    await inPage(() =>
      [...document.querySelectorAll('[role=dialog]')]
        .at(-1)
        ?.querySelector('[aria-label=Close]')
        ?.click(),
    );
    return until(
      (t) => ![...document.querySelectorAll('[role=dialog]')].some((d) => d.innerText.includes(t)),
      title,
    );
  };

  await inPage(() => document.querySelector('[aria-label=Settings]')?.click());
  if (check(await dialogWith('Settings'), 'option picker: Settings opens')) {
    // Clicked until its pickers show: the nav can render after the title.
    const shown = await until(() => {
      const effort = document.querySelector('[role=dialog] [aria-label=Effort]');
      if (!effort)
        [...document.querySelectorAll('[role=dialog] button')]
          .find((b) => b.innerText.trim() === 'Claude')
          ?.click();
      return Boolean(effort);
    });
    if (check(shown, 'option picker: Settings → Claude shows its pickers')) {
      const line = await run(inPage, `return besideName('Model');`);
      check(
        line.onLine && line.after,
        `option picker: Settings's Model select sits on its row's line, after the name (${JSON.stringify(line)})`,
      );
      await picks({ inPage, check }, 'Settings', ['Model', 'Permission mode', 'Effort']);
    }
    await closeTop('Settings');
  }

  await inPage(() => import('/features/tasks/newTask.ts').then((m) => m.openNewTask('p1')));
  if (check(await dialogWith('New task'), 'option picker: New task opens')) {
    await until(() => document.querySelector('[role=dialog] [aria-label=Agent]'));
    // Agent's ⓘ says what an agent is, whichever is picked; the fixture has none to pick.
    await picks({ inPage, check }, 'New task', ['Permission mode', 'Model', 'Effort']);
    const agent = await run(
      inPage,
      `return { shows: text(trigger('Agent')), hint: await hint('Agent') };`,
    );
    check(
      agent.shows === 'None' && agent.hint.includes('custom agents'),
      `option picker: New task's Agent shows None and its ⓘ (${JSON.stringify(agent)})`,
    );
    const off = await run(inPage, `return offReason('Permission mode', 'Yolo');`);
    check(
      off.disabled && off.tip && off.closed,
      `option picker: New task's Yolo is off and keeps its ⓘ (${JSON.stringify(off)})`,
    );
    await closeTop('New task');
  }

  // Through `until`, which retries: this evaluate, right after New task closes,
  // fails about half the runs under load with "Promise was collected" (its
  // dynamic imports' promise never settles); setting the target again is harmless.
  await until(async () => {
    const { useProjects } = await import('/state/projects/index.ts');
    const { useUi } = await import('/state/ui/index.ts');
    const task = Object.values(useProjects.getState().tasksByProject).flat()[0];
    useUi.getState().setTaskSettingsTarget(task);
    return true;
  });
  if (check(await dialogWith('Task settings'), 'option picker: Task settings opens')) {
    const restart = await run(
      inPage,
      `
      const before = text(trigger('Effort'));
      await pickByPointer('Effort', 'Low');
      const confirm = () => document.querySelector('[role=alertdialog]');
      const asked = !!confirm()?.contains(document.activeElement);
      key('Escape');
      for (let i = 0; i < 20 && confirm(); i++) await wait(100);
      await wait(400);
      return { asked, gone: !confirm(), focus: document.activeElement === trigger('Effort'), kept: text(trigger('Effort')) === before };
      `,
    );
    check(
      restart.asked && restart.gone && restart.focus && restart.kept,
      `option picker: a Task settings pick that asks to restart gives the focus back to the trigger once answered (${JSON.stringify(restart)})`,
    );
    const accepted = await run(
      inPage,
      `
      const before = { shows: text(trigger('Model')), hint: await hint('Model') };
      await pickNextByKey('Model');
      const confirm = () => document.querySelector('[role=alertdialog]');
      const asked = !!confirm()?.contains(document.activeElement);
      [...(confirm()?.querySelectorAll('button') ?? [])]
        .find((b) => b.innerText.trim() === 'Restart session')
        ?.click();
      for (let i = 0; i < 20 && confirm(); i++) await wait(100);
      for (let i = 0; i < 20 && text(trigger('Model')) === before.shows; i++) await wait(100);
      await wait(400);
      const after = { shows: text(trigger('Model')), focus: document.activeElement === trigger('Model'), hint: await hint('Model') };
      return { asked, before, after };
      `,
    );
    check(
      accepted.asked &&
        accepted.after.shows !== accepted.before.shows &&
        accepted.after.focus &&
        accepted.after.hint !== accepted.before.hint,
      `option picker: a Task settings pick, confirmed, holds, gives focus back and its ⓘ follows (${JSON.stringify(accepted)})`,
    );
    const mode = await run(inPage, `return hint('Permission mode');`);
    check(mode, `option picker: Task settings' Permission mode has its ⓘ ("${mode}")`);
    await closeTop('Task settings');
  }
}
