import type { ReactNode } from 'react';
import type { PrDetails, RelevantPr } from '@shared/pr';
import type { ReviewVerdict } from '@shared/prVerdict';
import { useNow } from '@renderer/platform';
import { usePrDetails } from './prHooks';
import {
  Badge,
  Button,
  Card,
  Collapsible,
  CollapsibleContent,
  Skeleton,
  TextLink,
  Tooltip,
} from '@renderer/ui/primitives';
import { PrStateIcon } from './PrStateIcon';
import { providerName } from '@shared/types';
import { prHead, yourStanding } from './prList';
import { PrMergeLine } from './ReviewHeader';
import { Highlight } from '@renderer/ui/components';
import { Markdown } from '@renderer/ui/blocks';
import type { PrSearchMatch } from './prSearch';
import type { RovingRow } from '@renderer/ui/hooks';

/** One PR in the task's PRs view: its card, its details read from the forge
 *  alone (no git), as the project page's are. */
export function ListedPr({
  pr,
  projectId,
  remote,
  row,
  described,
  onReview,
  match,
}: {
  pr: RelevantPr;
  projectId: string;
  /** The project's remote: where branch and people links point. */
  remote: string | null;
  row: RovingRow;
  /** Its description unfolded in the card (Space on it). */
  described: boolean;
  onReview: () => void;
  /** Where a search matched it. */
  match?: PrSearchMatch;
}) {
  const { details, error } = usePrDetails(projectId, pr);
  return (
    <PrCard
      pr={pr}
      details={details}
      error={error}
      remote={remote}
      row={row}
      description={details?.body ?? null}
      described={described}
      onReview={onReview}
      match={match}
    />
  );
}

/** How often the card's "You reviewed it 4 minutes ago" reads the time. */
const STANDING_TICK_MS = 30_000;

/** The card's line about the person. Its own component, so the clock's tick
 *  re-renders this text and not every card on the page. */
function Standing({ details }: { details: PrDetails }) {
  return yourStanding(details, useNow(STANDING_TICK_MS));
}

/** The review's standing, as its label says it. */
const VERDICT_LABELS: Record<ReviewVerdict, string> = {
  approved: 'Approved',
  changes_requested: 'Changes requested',
  pending: 'Review required',
};

/**
 * A PR as a card, wherever PRs are listed: its icon and title, number and review standing,
 * the merge line, and one line on where the person stands, held by a skeleton of its size
 * until the details come, so nothing moves. The card enters review mode; its links keep
 * their own clicks.
 */
export function PrCard({
  pr,
  details,
  error,
  remote,
  actions,
  row,
  description = null,
  described = false,
  onReview,
  match,
}: {
  pr: RelevantPr;
  /** Its details from the forge; null until they've come. */
  details: PrDetails | null;
  /** Why the details couldn't be read; null otherwise. */
  error: string | null;
  remote: string | null;
  actions?: ReactNode;
  /** A row of a roving list (the PRs view): its title is the row. */
  row?: RovingRow;
  /** Its description, which folds out under the card's lines; null while it loads. */
  description?: string | null;
  /** The description is unfolded. */
  described?: boolean;
  onReview: () => void;
  /** Where a search matched it: its title marked, and a line saying where else. */
  match?: PrSearchMatch;
}) {
  const head = prHead(pr, details, remote);
  return (
    <Collapsible asChild open={described}>
      <Card padding="none" interactive className="shrink-0">
        <div className="grid gap-2.5 px-4 pt-3.5 pb-2.5">
          <div className="grid gap-1">
            <div className="flex items-start gap-2">
              <Tooltip content={`${head.state} pull request`}>
                <span className="flex h-5 shrink-0 items-center">
                  <PrStateIcon state={head.state} />
                </span>
              </Tooltip>
              <h3 className="type-heading min-w-0 flex-1 wrap-break-word">
                <Button
                  variant="bare"
                  stretched
                  className="text-left"
                  aria-expanded={row ? described : undefined}
                  onClick={onReview}
                  {...row}
                >
                  <span className="sr-only">Review </span>
                  {match ? <Highlight text={head.title} ranges={match.title} /> : head.title}
                </Button>
              </h3>
              {actions && <div className="shrink-0">{actions}</div>}
            </div>
            <div className="flex items-center gap-2 pl-5.5">
              <span className="type-label tabular-nums">
                <TextLink href={head.url} title={`Open on ${providerName(head.provider)}`}>
                  #{head.number}
                </TextLink>
              </span>
              {pr.verdict && <Badge size="sm">{VERDICT_LABELS[pr.verdict]}</Badge>}
            </div>
          </div>
          <PrMergeLine review={head} remote={remote} yours={pr.viewer?.isAuthor ?? false} />
          {match?.where && (
            <p className="type-caption truncate">
              {match.where.label}:{' '}
              <Highlight text={match.where.snippet.text} ranges={match.where.snippet.ranges} />
            </p>
          )}
          {/* A div: the skeleton is one, which a <p> can't hold. */}
          <div className="type-body">
            {details ? (
              <Standing details={details} />
            ) : error ? (
              <span className="type-caption">Couldn't read your part in it: {error}</span>
            ) : (
              <Skeleton className="inline-block h-4 w-44 align-middle" />
            )}
          </div>
        </div>
        <div className="pb-1">
          {/* Only a row of the PRs view unfolds; each fold lays out as it mounts. */}
          {row && (
            <CollapsibleContent lazy>
              <div className="type-body mx-4 border-t border-line py-2.5">
                {description === null ? (
                  <span className="type-caption">Loading…</span>
                ) : description.trim() ? (
                  <Markdown text={description} />
                ) : (
                  <span className="type-caption">No description.</span>
                )}
              </div>
            </CollapsibleContent>
          )}
        </div>
      </Card>
    </Collapsible>
  );
}
