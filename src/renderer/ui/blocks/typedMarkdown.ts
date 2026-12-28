import { Marked, type Token, type Tokens } from 'marked';

/** Taken for no mark: what stands there is text. */
const never = () => undefined;

/** What `marks` matches is Markdown, by marked's own rule (`false` hands it on); else it is text. */
const only = (marks: RegExp) => (src: string) => (marks.test(src) ? false : undefined);

/** Whether the backticks `text` begins with come again on its line: two far apart are two stray ones. */
function closesOnItsLine(text: string): boolean {
  const [marks = ''] = /^`*/.exec(text) ?? [];
  const [line = ''] = text.split('\n', 1);
  return marks !== '' && line.includes(marks, marks.length);
}

/** What a `*` may open emphasis after: in `src/*.ts` and `2*3` it is a star. */
const BEFORE_EMPHASIS = /[\s([{"'“‘*>-]/;

/**
 * The Markdown a person means as they type a message: headings, quotes, lists
 * (`-`, `*`, `1.`), fenced code, `**bold**`, `*italics*` and inline code. All
 * else keeps its marks, since it is more often code or a log than formatting:
 * `<Tag>`, `__init__`, `---`, an indented line, a diff's `+`.
 */
const typed = new Marked({
  gfm: true,
  breaks: true,
  tokenizer: {
    code: never,
    def: never,
    hr: never,
    html: never,
    lheading: never,
    table: never,
    autolink: never,
    del: never,
    escape: never,
    link: never,
    reflink: never,
    tag: never,
    url: never,
    heading: only(/^ {0,3}#{1,6}[ \t]+\S/),
    blockquote: only(/^ {0,3}>(?:[ \t>]|\n|$)/),
    list: only(/^ {0,3}(?:[*-]|\d{1,9}\.)[ \t]+[^\s*-]/),
    codespan: (src) => (closesOnItsLine(src) ? false : undefined),
    emStrong: (src, _masked, before = '') =>
      src.startsWith('*') && (before === '' || BEFORE_EMPHASIS.test(before)) ? false : undefined,
  },
});

/** A typed message's tokens. */
export const typedTokens = (text: string): Token[] => joined(typed.lexer(text));

const isProse = ({ type }: Token) => type === 'paragraph' || type === 'text';

/** With lines that follow each other in one paragraph: marked starts another where a mark it was told to leave could have stood. */
function joined(tokens: Token[]): Token[] {
  const blocks: Token[] = [];
  for (const token of tokens) {
    const last = blocks.at(-1);
    if (last && isProse(last) && isProse(token)) {
      blocks[blocks.length - 1] = {
        type: 'paragraph',
        raw: last.raw + token.raw,
        tokens: [...inlineOf(last), { type: 'br', raw: '\n' }, ...inlineOf(token)],
      };
    } else blocks.push(token);
  }
  return blocks;
}

const inlineOf = (token: Token): Token[] => (token as Tokens.Paragraph).tokens ?? [token];
