/** A stretch of a message that is code, its marks included. */
export interface WrittenCode {
  start: number;
  end: number;
  /** Inline code without its backticks; null for a fenced block, which is drawn as Markdown. */
  inline: string | null;
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const INLINE = /(?<!`)(`+)(?!`)([^\n]*?[^`\n])\1(?!`)/g;

/** The code a message marks as Markdown does: fenced blocks, one left open running to the end, and `inline`. The rest of a message is no Markdown. */
export function codeIn(text: string): WrittenCode[] {
  const found: WrittenCode[] = [];
  let from = 0;
  for (const { start, end } of fencesIn(text)) {
    found.push(...inlineIn(text, from, start), { start, end, inline: null });
    from = end;
  }
  return [...found, ...inlineIn(text, from, text.length)];
}

function fencesIn(text: string): { start: number; end: number }[] {
  const fences: { start: number; end: number }[] = [];
  let open: { start: number; mark: string } | null = null;
  let at = 0;
  for (const line of text.split('\n')) {
    const [marked = '', mark = ''] = FENCE.exec(line) ?? [];
    const after = line.slice(marked.length);
    const end = at + line.length;
    if (open) {
      if (mark.startsWith(open.mark) && !after.trim()) {
        fences.push({ start: open.start, end });
        open = null;
      }
      // Backticks after the backticks are inline code on a line of its own.
    } else if (mark && !(mark.startsWith('`') && after.includes('`'))) {
      open = { start: at, mark };
    }
    at = end + 1;
  }
  return open ? [...fences, { start: open.start, end: text.length }] : fences;
}

const inlineIn = (text: string, from: number, to: number): WrittenCode[] =>
  [...text.slice(from, to).matchAll(INLINE)].map(({ index, 0: written, 2: code = '' }) => ({
    start: from + index,
    end: from + index + written.length,
    // The spaces that keep a backtick in the code off the marks.
    inline: code.trim() ? code.replace(/^ (.+) $/, '$1') : code,
  }));
