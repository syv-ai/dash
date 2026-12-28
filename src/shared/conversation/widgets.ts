/**
 * The widgets in a reply: a fenced block whose language is `widget` holds a
 * small HTML page, which the conversation runs in the block's place. Read here
 * rather than from Markdown's tokens, so that Markdown from elsewhere (a PR's
 * comments, an issue) never runs one, and a widget may be longer than the text
 * that is parsed.
 */
import { cutText, TEXT_LIMIT, type CutText } from './transcript';

/** A stretch of a reply; `raw` is all of it as written, so the parts joined are the reply. */
type ReplyPart = { raw: string } & (
  | { kind: 'text' }
  /** `isWhole` once its fence is closed. */
  | { kind: 'widget'; html: string; isWhole: boolean }
);

/** The longest widget that runs; a longer one is cut as text is. */
const WIDGET_LIMIT = 200_000;

const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/** The fence a line begins with, and what is written after it. */
function fenceOf(line: string): { fence: string; info: string } {
  const [all = '', fence = ''] = FENCE.exec(line) ?? [];
  return { fence, info: line.slice(all.length).trim() };
}

/** A reply in its parts, in order. A widget inside another block is that block's text. */
export function replyParts(reply: string): ReplyPart[] {
  if (!reply.includes('widget')) return [{ kind: 'text', raw: reply }];
  const parts: ReplyPart[] = [];
  const add = (kind: ReplyPart['kind'], raw: string) => {
    const last = parts.at(-1);
    if (kind === 'text' && last?.kind === 'text') last.raw += raw;
    else if (kind === 'text') parts.push({ kind, raw });
    else parts.push({ kind, raw, html: '', isWhole: false });
  };
  let open: { fence: string; widget: Extract<ReplyPart, { kind: 'widget' }> | null } | null = null;
  for (const line of reply.split(/(?<=\n)/)) {
    const { fence, info } = fenceOf(line);
    if (open) {
      const closes: boolean = !info && fence.startsWith(open.fence);
      const { widget }: { widget: typeof open.widget } = open;
      if (!widget) add('text', line);
      else {
        widget.raw += line;
        if (closes) widget.isWhole = true;
        else widget.html += line;
      }
      if (closes) open = null;
      continue;
    }
    // A backtick after the fence makes it inline code.
    const opens = !!fence && !(fence.startsWith('`') && info.includes('`'));
    const isWidget = opens && info === 'widget';
    add(isWidget ? 'widget' : 'text', line);
    const last = parts.at(-1);
    if (opens) open = { fence, widget: isWidget && last?.kind === 'widget' ? last : null };
  }
  return parts;
}

/** A reply cut for its length, its widgets kept whole: half a page is no page. */
export function cutReply(reply: string): CutText {
  if (reply.length <= TEXT_LIMIT) return cutText(reply);
  let text = '';
  let room = TEXT_LIMIT;
  for (const { kind, raw } of replyParts(reply)) {
    if (kind === 'widget' && raw.length <= WIDGET_LIMIT) {
      text += raw;
      continue;
    }
    text += raw.slice(0, room);
    if (raw.length > room) break;
    room -= raw.length;
  }
  return { text, cut: reply.length - text.length };
}
