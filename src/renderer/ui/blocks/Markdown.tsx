import { memo, useMemo, type ReactNode } from 'react';
import { marked, type Token, type Tokens } from 'marked';
import { cn } from '@renderer/lib';
import { CheckboxMark, Code, TextLink } from '@renderer/ui/primitives';
import { CodeBlock } from './CodeBlock';

/** Past this length the text shows as written, unparsed: marked's lexer is
 *  quadratic on some input (a long run of `[](`), so text that long, from
 *  anyone, would hold the window for seconds. */
const MAX_PARSED_CHARS = 20_000;

/** The text's tokens, or null where it shows as written: too long to parse
 *  (`MAX_PARSED_CHARS`), or text the lexer throws on (deep `>` nesting
 *  overflows its stack). */
function tokensOf(text: string): Token[] | null {
  if (text.length > MAX_PARSED_CHARS) return null;
  try {
    return marked.lexer(text, { gfm: true, breaks: true });
  } catch {
    return null;
  }
}

/** `compact` beside other things (a comment, a description); `prose` where the text is what is read. */
type Size = 'compact' | 'prose';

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
 * still being written.
 */
export const Markdown = memo(function Markdown({
  text,
  size = 'compact',
  isGrowing = false,
}: {
  text: string;
  size?: Size;
  isGrowing?: boolean;
}) {
  const tokens = useMemo(() => tokensOf(text), [text]);
  return (
    <div className="markdown-flow min-w-0 wrap-break-word">
      {tokens ? blocks(tokens, size, isGrowing) : <p className="whitespace-pre-wrap">{text}</p>}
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

function blocks(tokens: Token[], size: Size, isGrowing: boolean): ReactNode[] {
  return tokens.map((t, i) => block(t, i, size, isGrowing && i === tokens.length - 1));
}

function block(t: Token, key: number, size: Size, isGrowing: boolean): ReactNode {
  switch (t.type) {
    case 'space':
    case 'def':
      return null;
    case 'paragraph':
      return <p key={key}>{inline((t as Tokens.Paragraph).tokens)}</p>;
    case 'heading': {
      const h = t as Tokens.Heading;
      return (
        <p
          key={key}
          role="heading"
          aria-level={h.depth}
          className={HEADINGS[size][h.depth <= 2 ? 0 : 1]}
        >
          {inline(h.tokens)}
        </p>
      );
    }
    case 'code': {
      const c = t as Tokens.Code;
      return (
        <div key={key}>
          {c.lang === 'suggestion' && <div className="type-caption">Suggested change</div>}
          <CodeBlock code={c.text} lang={c.lang} size={size} isGrowing={isGrowing} />
        </div>
      );
    }
    case 'blockquote':
      return (
        <blockquote key={key} className="markdown-flow border-l-2 border-edge/25 pl-3 text-ink-2">
          {blocks((t as Tokens.Blockquote).tokens, size, isGrowing)}
        </blockquote>
      );
    case 'list': {
      const l = t as Tokens.List;
      const items = l.items.map((item, i) => (
        <li key={i} className={cn('markdown-flow', item.task && 'markdown-task')}>
          {item.tokens.map((c, j) =>
            c.type === 'checkbox' ? (
              checkbox(c as Tokens.Checkbox, j)
            ) : c.type === 'text' ? (
              <span key={j}>{inline((c as Tokens.Text).tokens ?? [c])}</span>
            ) : (
              block(
                c,
                j,
                size,
                isGrowing && i === l.items.length - 1 && j === item.tokens.length - 1,
              )
            ),
          )}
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
            {inline(c.tokens)}
          </Tag>
        );
      };
      return (
        <table key={key} className="w-full table-fixed border-collapse">
          <thead>
            <tr>{tb.header.map((c, i) => cell(c, i, true))}</tr>
          </thead>
          <tbody>
            {tb.rows.map((row, r) => (
              <tr key={r}>{row.map((c, i) => cell(c, i, false))}</tr>
            ))}
          </tbody>
        </table>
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
      return <p key={key}>{tx.tokens ? inline(tx.tokens) : decode(tx.text)}</p>;
    }
    default:
      return 'tokens' in t && t.tokens ? <p key={key}>{inline(t.tokens)}</p> : null;
  }
}

/** A task's checkbox: first in its item, or in the item's first paragraph where the list is loose. */
function checkbox({ checked }: Tokens.Checkbox, key: number): ReactNode {
  return <CheckboxMark key={key} checked={checked} className="relative top-0.5 mr-1.5" />;
}

function inline(tokens: Token[]): ReactNode[] {
  return tokens.map((t, i) => {
    switch (t.type) {
      case 'text': {
        const tx = t as Tokens.Text;
        return tx.tokens ? <span key={i}>{inline(tx.tokens)}</span> : decode(tx.text);
      }
      case 'checkbox':
        return checkbox(t as Tokens.Checkbox, i);
      case 'escape':
        return (t as Tokens.Escape).text;
      case 'strong':
        return (
          <strong key={i} className="font-semibold">
            {inline((t as Tokens.Strong).tokens)}
          </strong>
        );
      case 'em':
        return <em key={i}>{inline((t as Tokens.Em).tokens)}</em>;
      case 'del':
        return <del key={i}>{inline((t as Tokens.Del).tokens)}</del>;
      case 'codespan':
        return <Code key={i}>{(t as Tokens.Codespan).text}</Code>;
      case 'br':
        return <br key={i} />;
      case 'link':
      case 'image': {
        const l = t as Tokens.Link | Tokens.Image;
        // Long URLs break anywhere rather than widen the text.
        return (
          <span key={i} className="wrap-anywhere">
            <TextLink href={l.href} title={l.href}>
              {t.type === 'image' ? l.text || l.href : inline(l.tokens)}
            </TextLink>
          </span>
        );
      }
      case 'html':
        return /^<br\s*\/?>$/i.test((t as Tokens.HTML).text.trim()) ? <br key={i} /> : null;
      default:
        return 'tokens' in t && t.tokens ? <span key={i}>{inline(t.tokens)}</span> : t.raw;
    }
  });
}
