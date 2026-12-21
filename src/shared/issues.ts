import type { LinkedItem } from './types';

/** A GitHub issue or an Azure DevOps work item, by the forge it is on and its number there. */
export interface IssueRef {
  provider: LinkedItem['provider'];
  id: number;
}

/** The states that end a work item in Azure DevOps' default processes; any other is open. */
export const ADO_CLOSED_STATES: readonly string[] = ['Closed', 'Removed', 'Done'];

/** The most issues or work items a listing holds: the newest. */
export const ISSUE_LIST_LIMIT = 20;

/** An issue or work item as a list shows it. */
export interface IssueSummary extends IssueRef {
  title: string;
  url: string;
  /** GitHub: its state is open. Azure DevOps: its state is none of `ADO_CLOSED_STATES`. */
  open: boolean;
  /** As the forge words it: "Open" or "Closed" on GitHub, the work item's own state on Azure DevOps. */
  state: string;
  /** The work item's type on Azure DevOps; absent on GitHub. */
  kind?: string;
  /** GitHub's labels, Azure DevOps' tags. */
  labels: string[];
  assignees: string[];
}

export interface IssueComment {
  /** The forge's id for it: GitHub's node id, Azure DevOps' comment id. */
  id: string;
  author: string;
  createdAt: string;
  /** Markdown. */
  body: string;
}

/** An issue or work item with its text, as an expanded row and "Add to prompt" read it. */
export interface IssueDetail extends IssueSummary {
  /** Markdown. */
  body: string;
  /** Azure DevOps' further text fields ("Acceptance criteria"), in Markdown; none on GitHub. */
  sections: { heading: string; body: string }[];
  /** The newest comments the forge gave, oldest first. */
  comments: IssueComment[];
  /** How many older comments were left out (0 when none were). */
  earlierComments: number;
}

/** How a prompt names the item: `#123` on either forge. */
export function issueReference(ref: IssueRef): string {
  return `#${ref.id}`;
}

/** The longest a prompt context gets by default: several pages, well within a turn. */
const PROMPT_CONTEXT_MAX_CHARS = 16_000;

/**
 * The item as text for a prompt: its heading, a line of state, labels and
 * assignees, its URL, body, sections and comments. Over `maxChars`, whole
 * comments go first, oldest first, then the body is cut; a closing line then
 * says where the full text is, as it does when the forge held back older comments.
 */
export function issuePromptContext(
  detail: IssueDetail,
  maxChars: number = PROMPT_CONTEXT_MAX_CHARS,
): string {
  const head = [headingOf(detail), metaOf(detail), `URL: ${detail.url}`].filter(Boolean).join('\n');
  const sections = detail.sections
    .filter((s) => s.body.trim())
    .map((s) => `${s.heading}:\n${s.body.trim()}`);
  const comments = detail.comments.map(
    (c) => `${c.author}, ${c.createdAt.slice(0, 10)}:\n${c.body.trim()}`,
  );
  let body = detail.body.trim();
  const note = `Some of it was left out here; the full text is at ${detail.url}`;

  const compose = (kept: string[], cut: boolean) =>
    [
      head,
      body,
      ...sections,
      kept.length ? ['Comments:', ...kept].join('\n\n') : '',
      cut || detail.earlierComments > 0 ? note : '',
    ]
      .filter(Boolean)
      .join('\n\n');

  const whole = compose(comments, false);
  if (whole.length <= maxChars) return whole;

  for (let first = 1; first <= comments.length; first++) {
    const text = compose(comments.slice(first), true);
    if (text.length <= maxChars) return text;
  }
  const over = compose([], true).length - maxChars;
  body = cutText(body, Math.max(0, body.length - over - 1));
  if (body) body += '…';
  return cutText(compose([], true), maxChars);
}

function headingOf(detail: IssueDetail): string {
  const kind = detail.kind || (detail.provider === 'ado' ? 'Work item' : 'Issue');
  return `${kind} ${issueReference(detail)}: ${detail.title}`;
}

function metaOf(detail: IssueDetail): string {
  return [
    `State: ${detail.state}`,
    detail.labels.length ? `Labels: ${detail.labels.join(', ')}` : '',
    detail.assignees.length ? `Assignees: ${detail.assignees.join(', ')}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

/** `text`'s first `length` code units, one fewer when that would split a surrogate pair. */
function cutText(text: string, length: number): string {
  if (text.length <= length) return text;
  const last = text.charCodeAt(length - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? length - 1 : length);
}
