// The reveal key held alone (⌥ on macOS, Ctrl elsewhere) shows each shortcut
// on screen over its control, and its release hides them; a chord pressed
// before the wait ends shows none; with a dialog open only the dialog's own
// controls show theirs. The Node tests hold the rules (reveal.test.ts,
// shortcut-hints.test.ts); this checks them on the real page, where only
// the browser knows what is hidden, covered or scrolled away. cdp.mjs calls
// it with a task open.

const ALT = 1;
const CTRL = 2;
const SHIFT = 8;
const mac = process.platform === 'darwin';

const REVEAL = mac
  ? { key: 'Alt', code: 'AltLeft', windowsVirtualKeyCode: 18, modifiers: ALT }
  : { key: 'Control', code: 'ControlLeft', windowsVirtualKeyCode: 17, modifiers: CTRL };
const SHIFT_KEY = {
  key: 'Shift',
  code: 'ShiftLeft',
  windowsVirtualKeyCode: 16,
  modifiers: REVEAL.modifiers | SHIFT,
};

/**
 * The hints on screen, each with the control just past its top or bottom (it
 * stands clear below the control, or above it at the window's foot, unless
 * moved aside for a neighbour's) and whether it overlaps another hint.
 */
function readHints() {
  const all = [...document.querySelectorAll('[data-shortcut-hint]')];
  const boxes = all.map((hint) => hint.getBoundingClientRect());
  const overlap = (a, b) =>
    a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  return all.map((hint, i) => {
    const box = boxes[i];
    const x = box.left + box.width / 2;
    // Hidden: a neighbour's hint may stand where the control is looked for.
    const near = (y) => {
      hint.parentElement.style.visibility = 'hidden';
      const at = document.elementFromPoint(x, y);
      hint.parentElement.style.visibility = '';
      return { at, control: at?.closest('button, [role=tab], [role=switch], a') };
    };
    const above = near(box.top - 6);
    const { at: under, control } = above.control ? above : near(box.bottom + 6);
    return {
      keys: hint.textContent,
      control: control?.getAttribute('aria-label') ?? control?.textContent.trim() ?? null,
      inDialog: !!under?.closest('[role=dialog]'),
      overlaps: boxes.some((other, j) => j !== i && overlap(box, other)),
    };
  });
}

export async function shortcutHintChecks({ inPage, check, send }) {
  const key = (type, k) => send('Input.dispatchKeyEvent', { type, ...k });
  const hints = (waitMs) =>
    inPage(
      `async () => { await new Promise((r) => setTimeout(r, ${waitMs})); return (${readHints})(); }`,
    );

  // The app sidebar out of its rail (an open editor folds it), and its motion over.
  await inPage(async () => {
    document.querySelector('[aria-label="Show sidebar"]')?.click();
    await new Promise((r) => setTimeout(r, 1000));
  });
  await key('rawKeyDown', REVEAL);
  const early = await hints(100);
  const held = await hints(800);
  await key('keyUp', { ...REVEAL, modifiers: 0 });
  const released = await hints(100);
  const settings = held.find((h) => h.control === 'Settings');
  check(
    early.length === 0 &&
      settings?.keys &&
      held.every((h) => !h.inDialog && !h.overlaps) &&
      released.length === 0,
    `shortcut hints: holding ${REVEAL.key} alone shows each shortcut on its control (Settings' among them), none over another, after a beat, and letting go hides them (${JSON.stringify({ early, held, released })})`,
  );

  // Shift with it: a chord on its way, not a lone hold.
  await key('rawKeyDown', REVEAL);
  await key('rawKeyDown', SHIFT_KEY);
  const chord = await hints(600);
  await key('keyUp', { ...SHIFT_KEY, modifiers: REVEAL.modifiers });
  const after = await hints(600);
  await key('keyUp', { ...REVEAL, modifiers: 0 });
  check(
    chord.length === 0 && after.length === 0,
    `shortcut hints: another key pressed with it shows none, until ${REVEAL.key} is let go (${JSON.stringify({ chord, after })})`,
  );

  await inPage(() => document.querySelector('[aria-label=Settings]')?.click());
  const opened = await inPage(async () => {
    for (let i = 0; i < 30 && !document.querySelector('[role=dialog]'); i++) {
      await new Promise((r) => setTimeout(r, 100));
    }
    await new Promise((r) => setTimeout(r, 400));
    return !!document.querySelector('[role=dialog]');
  });
  if (check(opened, 'shortcut hints: Settings opens')) {
    await key('rawKeyDown', REVEAL);
    const inDialog = await hints(600);
    await key('keyUp', { ...REVEAL, modifiers: 0 });
    check(
      inDialog.every((h) => h.inDialog),
      `shortcut hints: with a dialog open, none shows for a control behind it (${JSON.stringify(inDialog)})`,
    );
    await inPage(() => document.querySelector('[role=dialog] [aria-label=Close]')?.click());
    await inPage(async () => {
      for (let i = 0; i < 30 && document.querySelector('[role=dialog]'); i++) {
        await new Promise((r) => setTimeout(r, 100));
      }
    });
  }
}
