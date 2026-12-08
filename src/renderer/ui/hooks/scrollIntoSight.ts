/** The ref of a list's current row (an active tab, a highlighted row): kept
 *  in sight in a box that scrolls. A row gets it as it becomes current (React
 *  attaches a ref that appears), so this runs once per change, as the row
 *  mounts or turns current. It jumps rather than glides, so reduced motion
 *  needs nothing. */
export function scrollIntoSight(el: HTMLElement | null): void {
  el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
