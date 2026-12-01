import { useState, type ReactElement } from 'react';
import { age } from '@shared/time';
import type { CommitSummary } from '@renderer/features/editor';
import { useMinuteClock } from '@renderer/platform';
import { HoverCard, TextLink } from '@renderer/ui/primitives';
import { LineStats } from '@renderer/ui/blocks';
import { useCommitLinks } from './useCommitLinks';

/**
 * A commit's hover card: its subject, its message, then the short hash
 * (linked to the commit's forge page once pushed), the author (linked to
 * their profile where the forge knows them), its age and line counts.
 */
export function CommitHoverCard({
  commit,
  cwd,
  side,
  children,
}: {
  commit: CommitSummary;
  /** The checkout the commit is read from (its remote gives the links). */
  cwd: string;
  side?: 'right' | 'left';
  /** The anchor: one element that takes a ref and spreads props. */
  children: ReactElement;
}) {
  const [peeked, setPeeked] = useState(false);
  const links = useCommitLinks(cwd, commit.hash, peeked);
  return (
    <HoverCard
      side={side}
      onOpen={() => setPeeked(true)}
      footer={
        <div className="type-caption flex items-center gap-2">
          <CommitHash hash={commit.shortHash} url={links.commitUrl} />
          <span>·</span>
          <CommitAuthor name={commit.authorName} url={links.authorUrl} className="truncate" />
          <span>·</span>
          <CommitAge authorDate={commit.authorDate} />
          <span className="ml-auto">
            <LineStats add={commit.additions} del={commit.deletions} />
          </span>
        </div>
      }
      content={
        <>
          <div className="type-heading wrap-break-word">{commit.subject || '(no subject)'}</div>
          {commit.body && <div className="type-body whitespace-pre-wrap">{commit.body}</div>}
        </>
      }
    >
      {children}
    </HoverCard>
  );
}

/** A commit's age; its clock runs only while the open card mounts it. */
function CommitAge({ authorDate }: { authorDate: number }) {
  const now = useMinuteClock();
  return <span className="tabular-nums">{age(authorDate * 1000, now)}</span>;
}

/** A commit's hash, a link to its forge page when it has one. */
export function CommitHash({
  hash,
  url,
  tabIndex,
}: {
  hash: string;
  url: string | null;
  /** The link's (`TextLink`'s). */
  tabIndex?: number;
}) {
  return (
    <span className="tabular-nums">
      {url ? (
        <TextLink href={url} title="Open the commit on the remote" tabIndex={tabIndex}>
          {hash}
        </TextLink>
      ) : (
        hash
      )}
    </span>
  );
}

/** A commit's author, a link to their forge profile when it is known. */
export function CommitAuthor({
  name,
  url,
  className,
  tabIndex,
}: {
  name: string;
  url: string | null;
  className?: string;
  /** The link's (`TextLink`'s). */
  tabIndex?: number;
}) {
  return (
    <span className={className}>
      {url ? (
        <TextLink href={url} title="Open the author's profile" tabIndex={tabIndex}>
          {name}
        </TextLink>
      ) : (
        name
      )}
    </span>
  );
}
