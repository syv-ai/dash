// IconButton's interactive behaviour, which the Node tests cannot reach (no
// DOM there): cdp.mjs calls this with its page helpers. The gallery's
// "Button · IconButton · Tooltip · Kbd" section holds a clickable tree row
// (`IconButtonsInRow`, a `TreeRow`) that counts the clicks and Enters
// it hears in `data-heard`, around a disabled "Archive (unavailable)"
// IconButton and an enabled "Open folder" one.

/**
 * A disabled IconButton keeps its click, and the Enter that would make one,
 * from the row it sits in; an enabled one's click reaches the row (stopping
 * it there is the caller's, as the sidebar's "New task" does).
 */
export async function galleryIconButtonChecks({ inPage, check }) {
  const heard = await inPage(`async () => {
    const row = document.querySelector('[data-heard]');
    if (!row) return null;
    const button = (label) => row.querySelector('[aria-label="' + label + '"]');
    // React commits the row's count after the handler; a tick lets it land.
    const settle = () => new Promise((r) => setTimeout(r, 50));
    const count = async () => (await settle(), Number(row.dataset.heard));
    const fire = async (el, event) => {
      el.dispatchEvent(event);
      return { heard: await count(), prevented: event.defaultPrevented };
    };
    const click = () => new MouseEvent('click', { bubbles: true, cancelable: true, view: window });
    const enter = () =>
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    const disabled = button('Archive (unavailable)');
    const enabled = button('Open folder');
    if (!disabled || !enabled) return null;
    return {
      before: await count(),
      disabledClick: await fire(disabled, click()),
      disabledEnter: await fire(disabled, enter()),
      enabledClick: await fire(enabled, click()),
    };
  }`);
  const { before, disabledClick, disabledEnter, enabledClick } = heard ?? {};
  const said = (v) => JSON.stringify(v ?? 'no row fixture');
  check(
    before === 0 && disabledClick?.heard === 0 && disabledClick.prevented,
    `icon button: a disabled one's click never reaches its row (${said(disabledClick)})`,
  );
  check(
    disabledEnter?.heard === 0 && disabledEnter.prevented,
    `icon button: a disabled one's Enter never reaches its row (${said(disabledEnter)})`,
  );
  check(
    enabledClick?.heard === 1 && !enabledClick.prevented,
    `icon button: an enabled one's click reaches its row (${said(enabledClick)})`,
  );
}
