import { memo, useMemo, useState, type ComponentType, type ReactNode } from 'react';
import { marked, type Token, type Tokens } from 'marked';
import { cn } from '@renderer/lib';
import { CheckboxMark, Code, TextLink } from '@renderer/ui/primitives';
import { CodeBlock } from './CodeBlock';
import { Copyable } from './Copyable';
import { Diagram } from './Diagram';
import { typedTokens } from './typedMarkdown';

/** Past this length the text shows as written, unparsed: marked's lexer is
 *  quadratic on some input (a long run of `[](`), so text that long, from
 *  anyone, would hold the window for seconds. */
const MAX_PARSED_CHARS = 20_000;

/** The text's tokens, or null where it shows as written: too long to parse
 *  (`MAX_PARSED_CHARS`), or text the lexer throws on (deep `>` nesting
 *  overflows its stack). */
function tokensOf(text: string, isTyped: boolean): Token[] | null {
  if (text.length > MAX_PARSED_CHARS) return null;
  try {
    return isTyped ? typedTokens(text) : marked.lexer(text, { gfm: true, breaks: true });
  } catch {
    return null;
  }
}

/** `compact` beside other things (a comment, a description); `prose` where the text is what is read. */
type Size = 'compact' | 'prose';

/**
 * What a caller draws itself inside the text (a path as a link to its file), each
 * a component: `Text` for a stretch of prose, `Code` for inline code, `Link` for a link.
 * `isGrowing` while the stretch is the text's end, still being written.
 */
export interface MarkdownParts {
  Text: ComponentType<{ text: string; isGrowing: boolean }>;
  Code: ComponentType<{ text: string }>;
  Link: ComponentType<{ href: string; children: ReactNode }>;
}

/** A link in Markdown, where the caller draws none of its own. */
export function MarkdownLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <TextLink href={href} title={href}>
      {children}
    </TextLink>
  );
}

const PLAIN: MarkdownParts = {
  Text: ({ text }) => text,
  Code: ({ text }) => <Code>{text}</Code>,
  Link: MarkdownLink,
};

/** How all of a text is drawn. */
interface Style {
  size: Size;
  parts: MarkdownParts;
  isTyped: boolean;
}

const HEADINGS: Record<Size, readonly [title: string, rest: string]> = {
  compact: ['type-heading', 'type-subheading'],
  prose: ['type-title', 'type-prose-heading'],
};

/**
 * Markdown (GitHub-flavoured) rendered as React elements from marked's tokens,
 * never as an HTML string: text written by anyone (a PR's other reviewers, an
 * agent) can't inject markup. Raw HTML in the source is dropped, keeping its
 * text. Long lines and code wrap rather than scroll sideways: at spaces, and
 * inside a word only when it can't fit a line on its own. Links open in the
 * browser. Text it can't parse, or too long to, shows as written. The type is
 * the caller's (`type-body`, or `type-prose` with `size="prose"`); the space
 * between blocks (`markdown-flow`) goes by it. `isGrowing` while its end is
 * still being written; `parts`, one object for good, for what the caller draws itself.
 * `isTyped` for a message a person typed, which is Markdown only in part (`typedMarkdown`)
 * and keeps its spaces.
 */
export const Markdown = memo(function Markdown({
  text,
  size = 'compact',
  isGrowing = false,
  parts = PLAIN,
  isTyped = false,
}: {
  text: string;
  size?: Size;
  isGrowing?: boolean;
  parts?: MarkdownParts;
  isTyped?: boolean;
}) {
  const tokens = useMemo(() => tokensOf(text, isTyped), [text, isTyped]);
  const style = { size, parts, isTyped };
  // Kept once it is whole: what still fades in goes on doing so.
  const [wasGrowing] = useState(isGrowing);
  return (
    <div
      className={cn(
        'markdown-flow min-w-0 wrap-break-word',
        wasGrowing && 'markdown-writing',
        isTyped && 'whitespace-pre-wrap',
      )}
    >
      {tokens ? blocks(tokens, style, isGrowing) : <p className="whitespace-pre-wrap">{text}</p>}
    </div>
  );
});

/** `&amp;` → `&`, for entities the source spelled out. Safe: a DOMParser
 *  document runs no scripts and loads nothing. */
function decode(s: string): string {
  if (!s.includes('&')) return s;
  return new DOMParser().parseFromString(s, 'text/html').documentElement.textContent ?? s;
}

/** Raw HTML's text: its comments and tags dropped, a `<` that never closes
 *  kept. One forward scan: a pattern's search for each `<` would be quadratic
 *  on text holding many and no `>`. */
function stripTags(html: string): string {
  let text = '';
  let from = 0;
  // Once a search finds no closer, none after it will either.
  let commentsClose = true;
  let tagsClose = true;
  const tagEnd = (at: number): number => {
    if (commentsClose && html.startsWith('<!--', at)) {
      const close = html.indexOf('-->', at + 4);
      if (close !== -1) return close + 3;
      commentsClose = false;
    }
    if (!tagsClose) return -1;
    const close = html.indexOf('>', at + 1);
    if (close === -1) tagsClose = false;
    return close === -1 ? -1 : close + 1;
  };
  for (let at = html.indexOf('<'); at !== -1; ) {
    const end = tagEnd(at);
    if (end === -1) {
      at = html.indexOf('<', at + 1);
      continue;
    }
    text += html.slice(from, at);
    from = end;
    at = html.indexOf('<', end);
  }
  return decode(text + html.slice(from));
}

function blocks(tokens: Token[], style: Style, isGrowing: boolean): ReactNode[] {
  return tokens.map((t, i) => block(t, i, style, isGrowing && i === tokens.length - 1));
}

function block(t: Token, key: number, style: Style, isGrowing: boolean): ReactNode {
  const { size } = style;
  switch (t.type) {
    case 'space':
    case 'def':
      return null;
    case 'paragraph':
      return <p key={key}>{inline((t as Tokens.Paragraph).tokens, style, isGrowing)}</p>;
    case 'heading': {
      const h = t as Tokens.Heading;
      return (
        <p
          key={key}
          role="heading"
          aria-level={h.depth}
          className={HEADINGS[size][h.depth <= 2 ? 0 : 1]}
        >
          {inline(h.tokens, style, isGrowing)}
        </p>
      );
    }
    case 'code': {
      const c = t as Tokens.Code;
      // Half a diagram is a syntax error.
      if (c.lang === 'mermaid' && !isGrowing) {
        return (
          <div key={key} className="markdown-apart">
            <Diagram source={c.text} size={size} />
          </div>
        );
      }
      return (
        <div key={key} className="markdown-apart">
          {c.lang === 'suggestion' && <div className="type-caption">Suggested change</div>}
          <CodeBlock code={c.text} lang={c.lang} size={size} isGrowing={isGrowing} />
        </div>
      );
    }
    case 'blockquote':
      return (
        <blockquote key={key} className="markdown-flow border-l-2 border-edge/25 pl-3 text-ink-2">
          {blocks((t as Tokens.Blockquote).tokens, style, isGrowing)}
        </blockquote>
      );
    case 'list': {
      const l = t as Tokens.List;
      const items = l.items.map((item, i) => (
        <li key={i} className={cn('markdown-flow', item.task && 'markdown-task')}>
          {item.tokens.map((c, j) => {
            const isEnd = isGrowing && i === l.items.length - 1 && j === item.tokens.length - 1;
            if (c.type === 'checkbox') return checkbox(c as Tokens.Checkbox, j);
            if (c.type !== 'text') return block(c, j, style, isEnd);
            return <span key={j}>{inline((c as Tokens.Text).tokens ?? [c], style, isEnd)}</span>;
          })}
        </li>
      ));
      const look = cn('markdown-list', l.loose && 'markdown-list-loose');
      return l.ordered ? (
        <ol
          key={key}
          start={l.start === '' ? undefined : l.start}
          className={cn(look, 'list-decimal')}
        >
          {items}
        </ol>
      ) : (
        <ul key={key} className={cn(look, 'list-disc')}>
          {items}
        </ul>
      );
    }
    case 'table': {
      const tb = t as Tokens.Table;
      const cell = (c: Tokens.TableCell, i: number, head: boolean) => {
        const Tag = head ? 'th' : 'td';
        return (
          <Tag
            key={i}
            className={cn(
              'border border-edge/15 px-2 py-1 text-left align-top',
              head && 'font-semibold',
            )}
          >
            {inline(c.tokens, style, isGrowing)}
          </Tag>
        );
      };
      return (
        <div key={key} className="markdown-apart">
          <Copyable text={tb.raw.trim()}>
            <table className="w-full table-fixed border-collapse">
              <thead>
                <tr>{tb.header.map((c, i) => cell(c, i, true))}</tr>
              </thead>
              <tbody>
                {tb.rows.map((row, r) => (
                  <tr key={r}>{row.map((c, i) => cell(c, i, false))}</tr>
                ))}
              </tbody>
            </table>
          </Copyable>
        </div>
      );
    }
    case 'hr':
      return <hr key={key} className="border-edge/15" />;
    case 'html': {
      const text = stripTags((t as Tokens.HTML).text).trim();
      return text ? <p key={key}>{text}</p> : null;
    }
    case 'text': {
      const tx = t as Tokens.Text;
      return <p key={key}>{tx.tokens ? inline(tx.tokens, style, isGrowing) : decode(tx.text)}</p>;
    }
    default:
      return 'tokens' in t && t.tokens ? (
        <p key={key}>{inline(t.tokens, style, isGrowing)}</p>
      ) : null;
  }
}

/** A task's checkbox: first in its item, or in the item's first paragraph where the list is loose. */
function checkbox({ checked }: Tokens.Checkbox, key: number): ReactNode {
  return <CheckboxMark key={key} checked={checked} className="relative top-0.5 mr-1.5" />;
}

function inline(tokens: Token[], style: Style, isGrowing: boolean): ReactNode[] {
  const { Text, Code: InlineCode, Link } = style.parts;
  return tokens.map((t, i) => {
    const isEnd = isGrowing && i === tokens.length - 1;
    switch (t.type) {
      case 'text': {
        const tx = t as Tokens.Text;
        if (tx.tokens) return <span key={i}>{inline(tx.tokens, style, isEnd)}</span>;
        return <Text key={i} text={style.isTyped ? tx.text : decode(tx.text)} isGrowing={isEnd} />;
      }
      case 'checkbox':
        return checkbox(t as Tokens.Checkbox, i);
      case 'escape':
        return (t as Tokens.Escape).text;
      case 'strong':
        return (
          <strong key={i} className="font-semibold">
            {inline((t as Tokens.Strong).tokens, style, isEnd)}
          </strong>
        );
      case 'em':
        return <em key={i}>{inline((t as Tokens.Em).tokens, style, isEnd)}</em>;
      case 'del':
        return <del key={i}>{inline((t as Tokens.Del).tokens, style, isEnd)}</del>;
      case 'codespan':
        return <InlineCode key={i} text={(t as Tokens.Codespan).text} />;
      case 'br':
        return <br key={i} />;
      case 'link':
      case 'image': {
        const l = t as Tokens.Link | Tokens.Image;
        // Long URLs break anywhere rather than widen the text.
        return (
          <span key={i} className="wrap-anywhere">
            <Link href={l.href}>
              {t.type === 'image'
                ? l.text || l.href
                : inline(l.tokens, { ...style, parts: PLAIN }, false)}
            </Link>
          </span>
        );
      }
      case 'html':
        return /^<br\s*\/?>$/i.test((t as Tokens.HTML).text.trim()) ? <br key={i} /> : null;
      default:
        return 'tokens' in t && t.tokens ? (
          <span key={i}>{inline(t.tokens, style, isEnd)}</span>
        ) : (
          t.raw
        );
    }
  });
}
