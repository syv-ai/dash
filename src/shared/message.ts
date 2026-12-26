/** Part of a text, by its characters: `start` up to `end`. */
export interface Stretch {
  start: number;
  end: number;
}

/**
 * A message to Claude, and which stretches of it were pasted: Claude Code tells
 * Claude so, as those may hold instructions the person did not write. In doubt a
 * stretch counts as pasted.
 */
export interface Message {
  text: string;
  /** In order, none over another. */
  pasted: readonly Stretch[];
}

export const typedMessage = (text: string): Message => ({ text, pasted: [] });

/** `stretches` in order and within `text`, those over each other as one, none cutting a character in two. */
function settled(text: string, stretches: readonly Stretch[]): Stretch[] {
  const cuts = (at: number) => /^[\ud800-\udbff][\udc00-\udfff]$/.test(text.slice(at - 1, at + 1));
  const out: Stretch[] = [];
  for (const stretch of [...stretches].sort((a, b) => a.start - b.start)) {
    let start = Math.max(0, stretch.start);
    let end = Math.min(text.length, stretch.end);
    if (start >= end) continue;
    if (cuts(start)) start--;
    if (cuts(end)) end++;
    const last = out.at(-1);
    if (last && start < last.end) last.end = Math.max(last.end, end);
    else out.push({ start, end });
  }
  return out;
}

/** Where `after` differs from `before`: one edit, `from` on, that took `before` up to `to` and left `after` up to `end`. */
function editBetween(before: string, after: string) {
  const shorter = Math.min(before.length, after.length);
  let from = 0;
  while (from < shorter && before[from] === after[from]) from++;
  let same = 0;
  while (same < shorter - from && before.at(-1 - same) === after.at(-1 - same)) same++;
  return { from, to: before.length - same, end: after.length - same };
}

/**
 * `message` once its text is `text`. `inserted` says how what is new came in; a
 * stretch, where it is known to stand. An edit within a pasted stretch is part of
 * it, and one across its edge leaves the rest pasted.
 */
export function edited(
  message: Message,
  text: string,
  inserted: 'typed' | 'pasted' | Stretch,
): Message {
  const { from, to, end } = editBetween(message.text, text);
  const carried = message.pasted.flatMap((stretch): Stretch[] => {
    if (stretch.end <= from) return [stretch];
    if (stretch.start >= to) {
      return [{ start: stretch.start + end - to, end: stretch.end + end - to }];
    }
    if (stretch.start >= from && stretch.end <= to) return [];
    return [{ start: Math.min(stretch.start, from), end: Math.max(stretch.end, to) + end - to }];
  });
  const news = inserted === 'typed' ? [] : [{ start: from, end }];
  if (typeof inserted === 'object') news.push(inserted);
  return { text, pasted: settled(text, [...carried, ...news]) };
}

/** Messages one after another, with `between` between them. */
export function joined(messages: readonly Message[], between: string): Message {
  let text = '';
  const pasted: Stretch[] = [];
  messages.forEach((message, i) => {
    if (i) text += between;
    const by = text.length;
    pasted.push(...message.pasted.map(({ start, end }) => ({ start: start + by, end: end + by })));
    text += message.text;
  });
  return { text, pasted };
}

/** The message in the stretches it is made of, in order. */
export function partsOf({ text, pasted }: Message): { text: string; isPasted: boolean }[] {
  const parts: { text: string; isPasted: boolean }[] = [];
  let at = 0;
  for (const { start, end } of settled(text, pasted)) {
    parts.push({ text: text.slice(at, start), isPasted: false });
    parts.push({ text: text.slice(start, end), isPasted: true });
    at = end;
  }
  parts.push({ text: text.slice(at), isPasted: false });
  return parts.filter((part) => part.text);
}
