import { Fragment, type CSSProperties } from 'react';
import {
  ExternalLink,
  GitPullRequest,
  Hash,
  Link,
  Link2,
  MoreHorizontal,
  TextQuote,
} from 'lucide-react';
import type { IssueDetail, IssueLabel, IssuePr } from '@shared/issues';
import { cn, errorText, plural } from '@renderer/lib';
import { openLink, useMinuteClock, useResource } from '@renderer/platform';
import { ago, fullDate } from '@shared/time';
import {
  Badge,
  Button,
  Card,
  CardHead,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Skeleton,
  TextLink,
  Tooltip,
} from '@renderer/ui/primitives';
import { IconButton, PersonLink } from '@renderer/ui/components';
import { Markdown } from '@renderer/ui/blocks';
import type { RovingRow } from '@renderer/ui/hooks';
import { providerName } from '@shared/types';
import { PrStateIcon } from '@renderer/features/review/views';
import { stateLook } from './issueMarks';
import { readRow, type IssueRow, type IssueWords } from './issueRows';
import { issueDetail } from './issueStore';
import { LabelBadge } from './LabelBadge';
import { shownComments } from './shownComments';

/** The most labels a card shows: past that they crowd its title out. */
const MAX_LABELS = 3;

const icon = { size: 14, strokeWidth: 1.8 } as const;

/** What a card's menu does with its item. */
export interface IssueCardActions {
  reference: () => void;
  addToPrompt: () => void;
  /** Absent once the item is linked with its text. */
  link?: () => void;
}

/**
 * One issue or work item in the Issues view: its state, title, `#id` (a link
 * to the forge), whether the task links it, its PRs and labels, who opened it
 * and when, who it is assigned to, and a menu of what to do with it. Its head
 * is the row: a press unfolds its text and comments under it.
 */
export function IssueCard({
  issue: listed,
  projectId,
  words,
  row,
  expanded,
  onToggle,
  actions,
  adding,
}: {
  issue: IssueRow;
  projectId: string;
  words: IssueWords;
  row: RovingRow;
  expanded: boolean;
  onToggle: () => void;
  actions: IssueCardActions;
  /** Its text is on its way into the prompt (`addIssueToPrompt`). */
  adding: boolean;
}) {
  const key = { projectId, id: listed.id };
  const reads = expanded || listed.unlisted;
  const read = useResource(issueDetail, reads ? key : null);
  // A folded card lets go of its text, so a refresh doesn't read it again; the
  // text last read is still there for the fold to close over.
  const text = reads ? read : issueDetail.get(key);
  const issue = readRow(listed, text.data);
  const forge = providerName(issue.provider);
  return (
    <Collapsible asChild open={expanded} onOpenChange={onToggle}>
      <Card padding="none" className="shrink-0">
        <CardHead>
          <div className="grid gap-1 px-4 py-3.5">
            <div className="flex items-start gap-2">
              <StateMark issue={issue} words={words} />
              <h3 className="type-heading min-w-0 flex-1 wrap-break-word">
                <CollapsibleTrigger asChild>
                  <Button variant="bare" stretched className="text-left" {...row}>
                    {issue.title}
                  </Button>
                </CollapsibleTrigger>
              </h3>
              <IssueMenu url={issue.url} forge={forge} actions={actions} adding={adding} />
            </div>
            <div className="flex flex-wrap items-center gap-2 pl-5.5">
              <span className="type-label tabular-nums">
                <TextLink href={issue.url} title={`Open on ${forge}`}>
                  #{issue.id}
                </TextLink>
              </span>
              {issue.linked && (
                <Tooltip content="Linked to this task">
                  <Badge size="sm">
                    <Link2 size={12} strokeWidth={2} aria-hidden />
                    This task
                  </Badge>
                </Tooltip>
              )}
              <PrMark prs={issue.pullRequests ?? []} />
              <Labels labels={issue.labels} />
            </div>
            <Meta issue={issue} />
          </div>
        </CardHead>
        {/* Outside the head, which a press toggles: its text selects and copies. */}
        <CollapsibleContent lazy>
          <div className="type-body mx-4 grid gap-3 border-t border-line pt-2.5 pb-3.5">
            {text.data ? (
              <IssueText detail={text.data} forge={forge} />
            ) : text.status === 'error' ? (
              <p className="type-caption">Could not read it: {errorText(text.error)}</p>
            ) : (
              <div className="grid gap-1.5" role="status" aria-label="Reading">
                <Skeleton className="h-3.5 w-11/12" />
                <Skeleton className="h-3.5 w-3/4" />
              </div>
            )}
          </div>
        </CollapsibleContent>
      </Card>
    </Collapsible>
  );
}

/** Where the item stands (`stateLook`); its place alone while only the link is known. */
function StateMark({ issue, words }: { issue: IssueRow; words: IssueWords }) {
  const look = stateLook(issue, words);
  if (!look) return <span aria-hidden className="w-3.5 shrink-0" />;
  const { icon: Icon, tone, color, label } = look;
  return (
    <Tooltip content={label}>
      <span
        className={cn('flex h-5 shrink-0 items-center', tone)}
        style={color ? ({ '--swatch': color } as CSSProperties) : undefined}
      >
        <Icon {...icon} aria-label={label} />
      </span>
    </Tooltip>
  );
}

/** The newest PR linked to the item, and how many more there are. */
function PrMark({ prs }: { prs: IssuePr[] }) {
  const [pr, ...more] = prs;
  if (!pr) return null;
  return (
    <span className="type-label inline-flex items-center gap-1 tabular-nums">
      {pr.state ? (
        <PrStateIcon state={pr.state} />
      ) : (
        <GitPullRequest {...icon} className="text-icon" aria-label="Pull request" />
      )}
      <TextLink href={pr.url} title={`Linked pull request${pr.state ? `, ${pr.state}` : ''}`}>
        #{pr.number}
      </TextLink>
      {more.length > 0 && (
        <Tooltip
          content={more.map((p) => [`#${p.number}`, p.state].filter(Boolean).join(' ')).join(', ')}
        >
          <span>+{more.length}</span>
        </Tooltip>
      )}
    </span>
  );
}

function Labels({ labels }: { labels: IssueLabel[] }) {
  const more = labels.slice(MAX_LABELS);
  return (
    <>
      {labels.slice(0, MAX_LABELS).map((label) => (
        <LabelBadge key={label.name} label={label} />
      ))}
      {more.length > 0 && (
        <Tooltip content={more.map((label) => label.name).join(', ')}>
          <span className="type-label tabular-nums">+{more.length}</span>
        </Tooltip>
      )}
    </>
  );
}

/** A work item's type and state, who opened the item and when, and who it is assigned to. */
function Meta({ issue }: { issue: IssueRow }) {
  const now = useMinuteClock();
  const { kind, state, author, assignees, createdAt } = issue;
  const facts = [
    kind && [kind, state].filter(Boolean).join(' · '),
    createdAt && (
      <>
        {author ? (
          <>
            <PersonLink {...author} /> opened{' '}
          </>
        ) : (
          'Opened '
        )}
        <Tooltip content={fullDate(createdAt)}>
          <span className="tabular-nums">{ago(createdAt, now)}</span>
        </Tooltip>
      </>
    ),
    assignees.length > 0 && (
      <>
        Assigned to{' '}
        {assignees.map((person, i) => (
          <Fragment key={person.name}>
            {i > 0 && ', '}
            <PersonLink {...person} />
          </Fragment>
        ))}
      </>
    ),
  ].filter(Boolean);
  if (facts.length === 0) return null;
  return (
    <p className="type-caption pl-5.5 wrap-break-word">
      {facts.map((fact, i) => (
        <Fragment key={i}>
          {i > 0 && ' · '}
          {fact}
        </Fragment>
      ))}
    </p>
  );
}

function IssueMenu({
  url,
  forge,
  actions,
  adding,
}: {
  url: string;
  forge: string;
  actions: IssueCardActions;
  adding: boolean;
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
        <DropdownMenuItem disabled={adding} onSelect={actions.addToPrompt}>
          <TextQuote {...icon} />
          {adding ? 'Adding to prompt…' : 'Add to prompt'}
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

/** The item's body, its further sections, then its comments, oldest first,
 *  as many as `shownComments` lets one commit render. */
function IssueText({ detail, forge }: { detail: IssueDetail; forge: string }) {
  const now = useMinuteClock();
  const sections = detail.sections.filter((s) => s.body.trim());
  const { comments, earlier } = shownComments(detail);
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
      {(comments.length > 0 || earlier > 0) && (
        <section className="grid gap-2">
          <h4 className="type-subheading">Comments</h4>
          {earlier > 0 && (
            <p className="type-caption">
              <TextLink href={detail.url}>
                {plural(earlier, 'earlier comment')} on {forge}
              </TextLink>
            </p>
          )}
          {comments.map((comment) => (
            <div key={comment.id} className="grid gap-0.5">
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
