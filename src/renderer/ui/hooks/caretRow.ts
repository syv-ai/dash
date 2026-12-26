/** What decides where a field's text wraps. */
const WRAPS_BY = [
  ...['font', 'letterSpacing', 'wordSpacing', 'tabSize', 'textIndent', 'lineHeight'],
  ...['overflowWrap', 'wordBreak', 'paddingLeft', 'paddingRight', 'direction'],
] as const;

/**
 * Whether the caret of a text field is on its first row and on its last, a
 * wrapped line's rows counted. A field says nothing of its rows, so its text is
 * laid out once more beside it, with marks to measure.
 */
export function caretRow(field: HTMLTextAreaElement): { isFirst: boolean; isLast: boolean } {
  const before = field.value.slice(0, field.selectionStart);
  const after = field.value.slice(field.selectionStart);
  const copy = document.createElement('div');
  const style = getComputedStyle(field);
  for (const name of WRAPS_BY) Reflect.set(copy.style, name, Reflect.get(style, name));
  Object.assign(copy.style, {
    position: 'fixed',
    visibility: 'hidden',
    boxSizing: 'border-box',
    whiteSpace: 'pre-wrap',
    width: `${field.clientWidth}px`,
  });
  const [first, caret, last] = [0, 1, 2].map(() => document.createElement('span'));
  // A row with nothing on it has no place to measure.
  last!.textContent = '\u200b';
  copy.append(first!, before, caret!, after, last!);
  document.body.append(copy);
  const [top, at, bottom] = [first!, after ? caret! : last!, last!].map(
    (mark) => mark.getBoundingClientRect().top,
  );
  copy.remove();
  return {
    isFirst: !before.includes('\n') && Math.abs(at! - top!) < 1,
    isLast: !after.includes('\n') && Math.abs(at! - bottom!) < 1,
  };
}
