/** Share of the editor's text column a card takes: wide enough to read a note as prose. */
const CARD_FRACTION = 0.7;
/** Below this a card stops shrinking with the editor (side by side halves the column). */
const MIN_CARD_PX = 360;

/**
 * A comment card's width (a note, a draft, a PR thread) over `contentWidth`
 * of code, never wider than the `room` the editor has for it.
 */
export function cardWidth(contentWidth: number, room: number): number {
  return Math.min(Math.max(Math.round(contentWidth * CARD_FRACTION), MIN_CARD_PX), room);
}
