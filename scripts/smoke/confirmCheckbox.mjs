// The app's `confirmWith()` with a checkbox (links plan §5), from the gallery's
// "Open app link" in its Dialog section: a link confirm opens on Cancel, its
// long URL wraps inside the dialog and scrolls under a checkbox that stays in
// view, a real press ticks the box, and the answer
// reports the box whichever button closes it. Presses and keys go through
// CDP's Input domain, so they are trusted events with Radix's own rules.

const TITLE = 'Open in Smoke App?';
const ESCAPE = { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 };

/** The link confirm's state, once it is up and its entry has settled (and its
 *  box is `checked`, when given); else null. */
function linkConfirm(title, checked) {
  const dialog = [...document.querySelectorAll('[role=alertdialog]')].find((d) =>
    d.innerText.includes(title),
  );
  if (!dialog || dialog.getAnimations({ subtree: true }).length > 0) return null;
  const centre = (el) => {
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  };
  const box = dialog.querySelector('[role=checkbox]');
  const open = [...dialog.querySelectorAll('button')].find((b) => b.innerText.trim() === 'Open');
  const message = [...dialog.querySelectorAll('p')].find((p) => p.innerText.startsWith('dash-'));
  const state = box?.getAttribute('aria-checked') ?? null;
  // `checked` crosses to the page as JSON, where a missing one is null.
  if (checked != null && state !== checked) return null;
  const within = (inner, outer) =>
    inner.top >= outer.top &&
    inner.bottom <= outer.bottom &&
    inner.left >= outer.left &&
    inner.right <= outer.right;
  const frame = dialog.getBoundingClientRect();
  const screen = { top: 0, left: 0, bottom: window.innerHeight, right: window.innerWidth };
  const scroller = message?.parentElement;
  return {
    focused: document.activeElement?.innerText.trim() ?? null,
    checked: state,
    box: box && centre(box),
    open: open && centre(open),
    wraps: Boolean(message) && message.scrollWidth <= message.clientWidth,
    inView: within(frame, screen),
    scrolls: Boolean(scroller) && scroller.scrollHeight > scroller.clientHeight,
    boxInView: Boolean(box) && within(box.getBoundingClientRect(), frame),
  };
}

/**
 * @param {object} t the smoke run's helpers
 * @param {(method: string, params?: object) => Promise<any>} t.send CDP
 * @param {(fn: Function, ...args: any[]) => Promise<any>} t.inPage
 * @param {(fn: Function, ...args: any[]) => Promise<any>} t.until
 * @param {(ok: unknown, what: string) => boolean} t.check
 */
export async function galleryConfirmCheckboxChecks({ send, inPage, until, check }) {
  const said = (v) => JSON.stringify(v);
  async function press({ x, y }) {
    const at = { x, y, button: 'left', clickCount: 1 };
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', buttons: 1, ...at });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', buttons: 0, ...at });
  }
  async function escape() {
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...ESCAPE });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...ESCAPE });
  }
  /** Opens the link confirm; its settled state, or null. */
  async function ask() {
    const asked = await inPage(() => {
      const b = [...document.querySelectorAll('button')].find(
        (e) => e.innerText.trim() === 'Open app link',
      );
      b?.scrollIntoView({ block: 'center' });
      b?.click();
      return Boolean(b);
    });
    return asked ? ((await until(linkConfirm, TITLE)) ?? null) : null;
  }
  /** The log line's last `link` answer once it is `want`, else what it last was. */
  const answered = (want) =>
    until((w) => {
      const line = document.querySelector('[data-gallery-log]')?.innerText ?? '';
      const last = line.split(' · ').findLast((e) => e.startsWith('link '));
      return last === `link ${w}` && !document.querySelector('[role=alertdialog]') && last;
    }, said(want));

  const first = await ask();
  if (!check(first, 'confirm checkbox: "Open app link" shows the link confirm')) return;
  check(
    first.focused === 'Cancel' && first.checked === 'false',
    `confirm checkbox: it opens on Cancel with the box unticked (${said(first)})`,
  );
  check(
    first.wraps && first.inView,
    `confirm checkbox: the long URL wraps inside the dialog (${said(first)})`,
  );
  check(
    first.scrolls && first.boxInView,
    `confirm checkbox: a URL taller than the dialog scrolls, the box stays in view (${said(first)})`,
  );

  await press(first.box);
  check(await until(linkConfirm, TITLE, 'true'), 'confirm checkbox: a press ticks the box');
  await press(first.open);
  check(
    await answered({ confirmed: true, checked: true }),
    'confirm checkbox: Open answers confirmed and checked',
  );

  const again = await ask();
  if (!check(again?.checked === 'false', 'confirm checkbox: a new ask starts unticked')) return;
  await press(again.box);
  check(await until(linkConfirm, TITLE, 'true'), 'confirm checkbox: a press ticks it again');
  // Esc either way, so a failed press leaves no confirm over the checks after it.
  await escape();
  check(
    await answered({ confirmed: false, checked: true }),
    'confirm checkbox: Esc answers not confirmed, and still reports the ticked box',
  );
}
