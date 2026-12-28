/**
 * Uses up the last click in every frame. For some seconds after one, a page may take the focus by
 * itself (without one `window.ts` holds it off), and so read what is typed elsewhere. Call it
 * before the focus is moved: a page asks for it again as soon as it is gone.
 */
export function spendClicks(): void {
  // Opening a window is what a click is used up by; main opens none for this address.
  // eslint-disable-next-line links/window-open -- no link: no window comes of it
  window.open('about:blank');
}
