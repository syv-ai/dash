import { caught } from '@shared/caught';
import { samePr, type PrRef, type PullRequestInfo, type RelevantPr } from '@shared/pr';
import type { PrSnapshot, TaskPrLink } from './taskPrsRepo';

/** How many of a task's links a read asks the forge about: the newest, as
 *  each read runs on every poll. */
const LINKS_ASKED = 10;

/** How a read reaches a task's linked PRs. */
export interface LinkedPrReads {
  /** The forge's PRs with these numbers, in any state (`list` with
   *  `numbers`); one it doesn't know is left out. */
  read(numbers: readonly number[]): Promise<RelevantPr[]>;
  /** Keep what the forge just answered as those links' snapshots. */
  note(prs: readonly (PrRef & PrSnapshot)[]): void;
}

const newestFirst = (a: PrRef, b: PrRef) => b.number - a.number;
const among = (prs: readonly PrRef[], pr: PrRef) => prs.some((p) => samePr(p, pr));

/** The links worth asking the forge about: not among `own` (the branch's
 *  PRs, which its own read answers), not merged when last read (a merged PR
 *  stays merged), the `LINKS_ASKED` newest of those, any never read first:
 *  a link past the cap is answered from its snapshot, so each needs one. */
function linksToAsk(links: readonly TaskPrLink[], own: readonly PrRef[]): TaskPrLink[] {
  const unmerged = links.filter((l) => !among(own, l) && l.snapshot?.state !== 'merged');
  const neverRead = unmerged.filter((l) => !l.snapshot);
  return [...neverRead, ...unmerged.filter((l) => l.snapshot)].slice(0, LINKS_ASKED);
}

const sameSnapshot = (link: TaskPrLink, pr: RelevantPr) =>
  !!link.snapshot &&
  link.snapshot.title === pr.title &&
  link.snapshot.url === pr.url &&
  link.snapshot.state === pr.state;

/** The forge's answer for `asked`, the snapshots it moved kept; null when it
 *  failed. A snapshot that can't be written is only a read to make again. */
async function freshPrs(asked: readonly TaskPrLink[], reads: LinkedPrReads) {
  if (asked.length === 0) return [];
  try {
    const fresh = (await reads.read(asked.map((l) => l.number))).filter((p) => among(asked, p));
    const moved = fresh.filter((p) => !asked.some((l) => samePr(l, p) && sameSnapshot(l, p)));
    if (moved.length > 0) reads.note(moved);
    return fresh;
  } catch (err) {
    caught('linkedPrs.read', err);
    return null;
  }
}

/** A forge's PR as the badge's PR. */
export const prInfoOf = (pr: RelevantPr): PullRequestInfo => ({
  number: pr.number,
  title: pr.title,
  url: pr.url,
  state: pr.state,
  provider: pr.provider,
  ...(pr.headSha ? { headSha: pr.headSha } : {}),
  ci: pr.state === 'open' ? pr.ci : null,
});

/**
 * A task's linked PRs for its badge, but those among `own`, newest first:
 * each as the forge answers it now when asked (`linksToAsk`), else as last
 * read; one never read and not answered now is left out. Null when the
 * forge couldn't be asked and that would leave out a link never read, so
 * none is dropped. Never rejects: the branch's own PRs never wait on this.
 */
export async function linkedPrInfos(
  links: readonly TaskPrLink[],
  own: readonly PrRef[],
  reads: LinkedPrReads,
): Promise<PullRequestInfo[] | null> {
  const asked = linksToAsk(links, own);
  const fresh = await freshPrs(asked, reads);
  if (!fresh && asked.some((l) => !l.snapshot)) return null;
  return links
    .filter((l) => !among(own, l))
    .flatMap((l): PullRequestInfo[] => {
      const now = fresh?.find((p) => samePr(p, l));
      if (now) return [prInfoOf(now)];
      return l.snapshot ? [{ provider: l.provider, number: l.number, ...l.snapshot }] : [];
    })
    .sort(newestFirst);
}

/**
 * A task's linked PRs that are open now, for the PRs view, but those among
 * `own` (the branch's from and into), newest first; asks only `linksToAsk`,
 * and nothing without one. Null when the forge couldn't be asked.
 */
export async function linkedRelevantPrs(
  links: readonly TaskPrLink[],
  own: readonly PrRef[],
  reads: LinkedPrReads,
): Promise<RelevantPr[] | null> {
  const fresh = await freshPrs(linksToAsk(links, own), reads);
  return fresh && fresh.filter((p) => p.state === 'open').sort(newestFirst);
}
