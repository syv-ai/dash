import {
  CircleCheck,
  CircleDot,
  ExternalLink,
  Hash,
  Link,
  MoreHorizontal,
  TextQuote,
} from 'lucide-react';
import type { IssueDetail } from '@shared/issues';
import { errorText, plural } from '@renderer/lib';
import { openLink, useMinuteClock, useResource } from '@renderer/platform';
import { ago } from '@shared/time';
import {
  Badge,
  Button,
  Card,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Skeleton,
  TextLink,
  Tooltip,
} from '@renderer/ui/primitives';
import { IconButton, Markdown } from '@renderer/ui/components';
import type { RovingRow } from '@renderer/ui/hooks';
import { providerName } from '@renderer/features/review';
import type { IssueRow, IssueWords } from './issueRows';
import { issueDetail } from './issueStore';

/** The most labels a card shows: past that they crowd its title out. */
const MAX_LABELS = 3;

const icon = { size: 14, strokeWidth: 1.8 } as const;

/** What a card's menu does with its item. */
export interface IssueCardActions {
  reference: () => void;
  addToPrompt: () => void;
  /** Absent once the item is linked. */
  link?: () => void;
}

/**
 * One issue or work item in the Issues view: its state, title, `#id` (a link
 * to the forge), labels and who it is assigned to, and a menu of what to do
 * with it. Its title is the row: a press shows its text and comments under
 * it, read as it first opens.
 */
export function IssueCard({
  issue,
  projectId,
  words,
  row,
  expanded,
  onToggle,
  actions,
}: {
  issue: IssueRow;
  projectId: string;
  words: IssueWords;
  row: RovingRow;
  expanded: boolean;
  onToggle: () => void;
  actions: IssueCardActions;
}) {
  const text = useResource(issueDetail, expanded ? { projectId, id: issue.id } : null);
  // Its text, once read, is the freshest word on its state and people.
  const shown: IssueRow = text.data ? { ...text.data, linked: issue.linked } : issue;
  const forge = providerName(shown.provider);
  const meta = [
    shown.kind && shown.state ? `${shown.kind} · ${shown.state}` : null,
    shown.assignees.length > 0 ? `Assigned to ${shown.assignees.join(', ')}` : null,
  ].filter(Boolean);
  return (
    <Card padding="none" interactive className="shrink-0">
      <div className="grid gap-2.5 px-4 py-3.5">
        <div className="grid gap-1">
          <div className="flex items-start gap-2">
            <StateMark issue={shown} words={words} />
            <h3 className="type-heading min-w-0 flex-1 wrap-break-word">
              <Button
                variant="bare"
                stretched
                className="text-left"
                aria-expanded={expanded}
                onClick={onToggle}
                {...row}
              >
                {shown.title}
              </Button>
            </h3>
            <IssueMenu url={shown.url} forge={forge} actions={actions} />
          </div>
          <div className="flex flex-wrap items-center gap-2 pl-5.5">
            <span className="type-label tabular-nums">
              <TextLink href={shown.url} title={`Open on ${forge}`}>
                #{shown.id}
              </TextLink>
            </span>
            {shown.linked && <Badge size="sm">Linked</Badge>}
            {shown.labels.slice(0, MAX_LABELS).map((label) => (
              <Badge key={label} size="sm">
                {label}
              </Badge>
            ))}
          </div>
          {meta.length > 0 && <p className="type-caption pl-5.5">{meta.join(' · ')}</p>}
        </div>
        {expanded && (
          <div className="type-body animate-fade-in grid gap-3 border-t border-line pt-2.5">
            {text.data ? (
              <IssueText detail={text.data} forge={forge} />
            ) : text.status === 'error' ? (
              <p className="type-caption">Couldn't read it: {errorText(text.error)}</p>
            ) : (
              <div className="grid gap-1.5" role="status" aria-label="Reading">
                <Skeleton className="h-3.5 w-11/12" />
                <Skeleton className="h-3.5 w-3/4" />
              </div>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}

/** Open or closed, as a neutral mark (colour means agent state); none where the link doesn't say. */
function StateMark({ issue, words }: { issue: IssueRow; words: IssueWords }) {
  if (issue.open === null) return <span aria-hidden className="w-3.5 shrink-0" />;
  const Icon = issue.open ? CircleDot : CircleCheck;
  const label = `${issue.state} ${words.one}`;
  return (
    <Tooltip content={label}>
      <span className="flex h-5 shrink-0 items-center text-icon">
        <Icon {...icon} aria-label={label} />
      </span>
    </Tooltip>
  );
}

function IssueMenu({
  url,
  forge,
  actions,
}: {
  url: string;
  forge: string;
  actions: IssueCardActions;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton size="sm" title="More">
          <MoreHorizontal {...icon} />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={actions.reference}>
          <Hash {...icon} />
          Reference in prompt
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={actions.addToPrompt}>
          <TextQuote {...icon} />
          Add to prompt
        </DropdownMenuItem>
        {actions.link && (
          <DropdownMenuItem onSelect={actions.link}>
            <Link {...icon} />
            Link to task
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={() => void openLink(url)}>
          <ExternalLink {...icon} />
          Open on {forge}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The item's body, its further sections, then its comments, oldest first. */
function IssueText({ detail, forge }: { detail: IssueDetail; forge: string }) {
  const now = useMinuteClock();
  const sections = detail.sections.filter((s) => s.body.trim());
  return (
    <>
      {detail.body.trim() ? (
        <Markdown text={detail.body} />
      ) : (
        <p className="type-caption">No description.</p>
      )}
      {sections.map((section) => (
        <section key={section.heading} className="grid gap-1">
          <h4 className="type-subheading">{section.heading}</h4>
          <Markdown text={section.body} />
        </section>
      ))}
      {(detail.comments.length > 0 || detail.earlierComments > 0) && (
        <section className="grid gap-2">
          <h4 className="type-subheading">Comments</h4>
          {detail.earlierComments > 0 && (
            <p className="type-caption">
              <TextLink href={detail.url}>
                {plural(detail.earlierComments, 'earlier comment')} on {forge}
              </TextLink>
            </p>
          )}
          {detail.comments.map((comment) => (
            <div key={`${comment.author}\0${comment.createdAt}`} className="grid gap-0.5">
              <p className="type-caption">
                {comment.author} · {ago(comment.createdAt, now, 'long')}
              </p>
              <Markdown text={comment.body} />
            </div>
          ))}
        </section>
      )}
    </>
  );
}
