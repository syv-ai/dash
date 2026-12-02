import { execFile } from 'child_process';
import { promisify } from 'util';
import type { CheckoutVsHead, PrFile } from '@shared/types';
import { prTaskBranch } from '@shared/prBranch';
import { gitStderr } from './gitStderr';
import { IpcError } from '@main/utils/errors';
import { RemoteError, remoteFailure, type RemoteFailure } from './remoteFailure';

const execFileAsync = promisify(execFile);

/** Runs git in `cwd` and returns stdout; rejects on a non-zero exit. */
export type RunGit = (cwd: string, args: string[], timeoutMs: number) => Promise<string>;

/** A local git read or ref write. */
export const GIT_LOCAL_TIMEOUT_MS = 15_000;
/** A push runs the repository's pre-push hooks, which can take a while. */
export const GIT_PUSH_TIMEOUT_MS = 10 * 60_000;

export const runGit: RunGit = async (cwd, args, timeout) =>
  (await execFileAsync('git', args, { cwd, timeout, maxBuffer: 16 * 1024 * 1024 })).stdout;

/** The URL git would use for `remote` (the current branch's remote when
 *  omitted), with no network call; undefined when git can't say. */
export const remoteUrl = (cwd: string, run: RunGit = runGit, remote?: string) =>
  run(cwd, ['ls-remote', '--get-url', ...(remote ? [remote] : [])], GIT_LOCAL_TIMEOUT_MS).then(
    (out) => out.trim() || undefined,
    () => undefined,
  );

/**
 * The URL a plain `git push` from `cwd` goes to: its remote's
 * `remote.<name>.pushurl`, else that remote's URL. The remote is the current
 * branch's `pushRemote`, else `remote.pushDefault`, else its `remote`, else
 * origin. No network call; undefined when git can't say.
 */
export async function pushUrl(cwd: string, run: RunGit = runGit): Promise<string | undefined> {
  const read = (args: string[]) =>
    run(cwd, args, GIT_LOCAL_TIMEOUT_MS).then(
      (out) => out.trim() || undefined,
      () => undefined,
    );
  const config = (key: string) => read(['config', '--get', key]);
  const branch = await read(['symbolic-ref', '--short', 'HEAD']);
  const name =
    (branch && (await config(`branch.${branch}.pushRemote`))) ||
    (await config('remote.pushDefault')) ||
    (branch && (await config(`branch.${branch}.remote`))) ||
    'origin';
  return (await config(`remote.${name}.pushurl`)) ?? remoteUrl(cwd, run, name);
}

const has = (cwd: string, sha: string, run: RunGit) =>
  run(cwd, ['cat-file', '-e', `${sha}^{commit}`], GIT_LOCAL_TIMEOUT_MS).then(
    () => true,
    () => false,
  );

/**
 * Make each of `shas` present in the checkout at `cwd`, fetching the missing
 * ones from origin by sha in one go, then, for any still missing,
 * `fallbackRefs` (a PR's own ref, which holds its head even from a fork).
 * GitHub serves any reachable commit by its sha; whether Azure Repos does
 * isn't documented, so its PR ref is the fallback there. Throws a
 * `MissingCommitError` with git's reason when one is still missing.
 */
export async function ensureCommits(
  cwd: string,
  shas: string[],
  run: RunGit = runGit,
  fallbackRefs: readonly string[] = [],
): Promise<void> {
  const wanted = [...new Set(shas.filter(Boolean))];
  const absent = async (list: string[]) => {
    const out: string[] = [];
    for (const sha of list) if (!(await has(cwd, sha, run))) out.push(sha);
    return out;
  };
  const errors: unknown[] = [];
  const fetchFromOrigin = (what: readonly string[]) =>
    run(cwd, ['fetch', '--no-tags', 'origin', ...what], 60_000).catch((err: unknown) => {
      errors.push(err);
    });
  let missing = await absent(wanted);
  if (missing.length === 0) return;
  await fetchFromOrigin(missing);
  missing = await absent(missing);
  if (missing.length > 0 && fallbackRefs.length > 0) {
    await fetchFromOrigin(fallbackRefs);
    missing = await absent(missing);
  }
  if (missing.length === 0) return;
  const ctx = { remote: errors.length ? await remoteUrl(cwd, run, 'origin') : undefined };
  const failures = errors.map(
    (err): RemoteFailure =>
      remoteFailure(err, ctx) ?? { kind: 'other', message: 'git fetch failed' },
  );
  // Both fetches reach the same origin, so a sign-in or network failure reads
  // the same on each and the first says it; only a fetch by sha that origin
  // refused as unknown says less than whatever the fallback ref then hit.
  throw new MissingCommitError(
    missing[0]!,
    failures.find((f) => f.kind !== 'other' || !NOT_SERVED.test(f.message)) ?? null,
  );
}

/** A commit `ensureCommits` couldn't get from origin, an expected answer: why
 *  (`REMOTE`), or a null `failure` when origin answered but served nothing
 *  that holds it (`NOT_FOUND`). */
export class MissingCommitError extends IpcError {
  constructor(
    readonly sha: string,
    readonly failure: RemoteFailure | null,
  ) {
    super(
      failure
        ? `Could not fetch ${sha.slice(0, 8)} from origin: ${failure.message}`
        : `Could not fetch ${sha.slice(0, 8)}: origin doesn't have it`,
      failure ? 'REMOTE' : 'NOT_FOUND',
      { link: failure?.link },
    );
    this.name = 'MissingCommitError';
  }
}

/** Git's words for "origin won't serve that object or ref": not a cause by itself. */
const NOT_SERVED =
  /not our ref|couldn't find remote ref|no such remote ref|unadvertised object|did not send all necessary objects/i;

/**
 * Whether a failed `git fetch <src> <ref>:refs/heads/<b>` failed only because
 * `b` can't move: it diverged from the fetched head (non-fast-forward) or is
 * checked out in a worktree. Keeping the branch is right then; any other
 * failure (network, auth, a missing ref) is a real one.
 */
const isFastForwardConflict = (err: unknown): boolean =>
  /non-fast-forward|\[rejected\]|refusing to fetch into branch|checked out/i.test(gitStderr(err));

const hasRef = (cwd: string, ref: string, run: RunGit) =>
  run(cwd, ['rev-parse', '--verify', '--quiet', ref], GIT_LOCAL_TIMEOUT_MS).then(
    () => true,
    () => false,
  );

/**
 * Fetch `refspec` (`<src>:refs/heads/<branch>`) from `source` into the
 * checkout. No leading '+': an existing branch fast-forwards to the head, and
 * one that diverged (or is checked out) is kept as is rather than rewound.
 * Any other failure throws a `RemoteError`.
 */
export async function fetchHeadInto(
  cwd: string,
  source: string,
  refspec: string,
  branch: string,
  run: RunGit = runGit,
): Promise<void> {
  try {
    await run(cwd, ['fetch', '--no-tags', '--', source, refspec], 60_000);
  } catch (err) {
    if (isFastForwardConflict(err) && (await hasRef(cwd, `refs/heads/${branch}`, run))) return;
    // A URL source stays out of the message: it may carry user info.
    const named = /^[\w.-]+$/.test(source) && source !== '.';
    const remote = named ? await remoteUrl(cwd, run, source) : source;
    const what = `Could not fetch ${refspec.split(':')[0]}${named ? ` from ${source}` : ''}`;
    throw RemoteError.of(what, err, { remote });
  }
}

/**
 * Put origin's `branch` on the local branch of that name, tracking it: a new
 * one is created with origin's as its upstream, an existing one fast-forwards
 * (see `fetchHeadInto`) and gets that upstream if it has none. A failed fetch
 * throws a `RemoteError`.
 */
export async function fetchOriginBranch(
  cwd: string,
  branch: string,
  run: RunGit = runGit,
): Promise<void> {
  const remote = `refs/remotes/origin/${branch}`;
  try {
    await run(cwd, ['fetch', '--no-tags', 'origin', `+refs/heads/${branch}:${remote}`], 60_000);
  } catch (err) {
    const origin = await remoteUrl(cwd, run, 'origin');
    throw RemoteError.of(`Could not fetch ${branch} from origin`, err, { remote: origin });
  }
  if (!(await hasRef(cwd, `refs/heads/${branch}`, run))) {
    await run(cwd, ['branch', '--track', branch, remote], GIT_LOCAL_TIMEOUT_MS);
    return;
  }
  await fetchHeadInto(cwd, '.', `${remote}:refs/heads/${branch}`, branch, run);
  const tracks = await run(
    cwd,
    ['config', '--get', `branch.${branch}.merge`],
    GIT_LOCAL_TIMEOUT_MS,
  ).then(
    (out) => !!out.trim(),
    () => false,
  );
  if (!tracks)
    await run(cwd, ['branch', `--set-upstream-to=${remote}`, branch], GIT_LOCAL_TIMEOUT_MS);
}

/**
 * Put PR `pr`'s head on its task branch (see `prTaskBranch`) and answer its
 * name: a same-repo PR's from origin, tracking it (`origin`); a fork's through
 * the forge's own `fork` fetch, which sets no upstream.
 */
export async function preparePrBranch(
  pr: { number: number; headRefName: string; fromFork: boolean },
  fetch: { origin: (branch: string) => Promise<void>; fork: (branch: string) => Promise<void> },
): Promise<string> {
  const branch = prTaskBranch(pr);
  await (pr.fromFork ? fetch.fork : fetch.origin)(branch);
  return branch;
}

/**
 * Lines added and deleted on `head` since its merge-base with `base` (`git
 * diff --shortstat base...head`); null unless both commits are in the
 * checkout already, since nothing is fetched for it, or git can't say.
 */
export async function localDiffStat(
  cwd: string,
  base: string,
  head: string,
  run: RunGit = runGit,
): Promise<{ additions: number; deletions: number } | null> {
  if (!base || !head || !(await has(cwd, base, run)) || !(await has(cwd, head, run))) return null;
  try {
    const out = await run(cwd, ['diff', '--shortstat', `${base}...${head}`], GIT_LOCAL_TIMEOUT_MS);
    const count = (what: string) => Number(new RegExp(`(\\d+) ${what}`).exec(out)?.[1] ?? 0);
    return { additions: count('insertion'), deletions: count('deletion') };
  } catch {
    return null;
  }
}

/** Which of `paths` exist in commit `sha`. */
export async function filesAtCommit(
  cwd: string,
  sha: string,
  paths: string[],
  run: RunGit = runGit,
): Promise<Set<string>> {
  if (paths.length === 0) return new Set();
  const out = await run(
    cwd,
    ['ls-tree', '-r', '--name-only', sha, '--', ...paths],
    GIT_LOCAL_TIMEOUT_MS,
  );
  return new Set(out.split('\n').filter(Boolean));
}

const ZERO_SHA = /^0+$/;

/**
 * The files of `git diff -z --raw --numstat -M --no-abbrev`: each file's status
 * and head blob from the raw records, its line counts from the numstat ones
 * (a binary file counts 0/0).
 */
export function parseRawNumstat(out: string): PrFile[] {
  const tokens = out.split('\0');
  const files = new Map<string, PrFile>();
  const stats = new Map<string, { additions: number; deletions: number }>();
  const count = (n: string) => (n === '-' ? 0 : Number(n) || 0);
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (t.startsWith(':')) {
      const [, , , dst = '', status = ''] = t.slice(1).split(' ');
      const kind = status[0];
      const renamed = kind === 'R' || kind === 'C';
      const oldPath = renamed ? tokens[++i]! : undefined;
      const path = tokens[++i]!;
      files.set(path, {
        path,
        status:
          kind === 'A' || kind === 'C'
            ? 'added'
            : kind === 'D'
              ? 'deleted'
              : kind === 'R'
                ? 'renamed'
                : 'modified',
        ...(kind === 'R' ? { oldPath } : {}),
        additions: 0,
        deletions: 0,
        blob: kind === 'D' || ZERO_SHA.test(dst) ? null : dst,
      });
      continue;
    }
    const m = /^(\d+|-)\t(\d+|-)\t(.*)$/s.exec(t);
    if (!m) continue;
    let path = m[3]!;
    // A rename's numstat leaves its own path empty; old and new path follow.
    if (!path) path = tokens[(i += 2)]!;
    stats.set(path, { additions: count(m[1]!), deletions: count(m[2]!) });
  }
  return [...files.values()].map((f) => ({ ...f, ...stats.get(f.path) }));
}

/**
 * The local-git facts of a PR, the same on every forge: its files and commit
 * count over base..head, and how far the base branch's tip (as the forge
 * reports it, present in the checkout) has moved past head; null without one.
 */
export async function prLocalStats(
  cwd: string,
  { base, head, baseTip }: { base: string; head: string; baseTip: string | null },
  run: RunGit = runGit,
): Promise<{ files: PrFile[]; commits: number; behindBase: number | null }> {
  const countOf = (out: string) => Number(out.trim()) || 0;
  const [diff, commits, behindBase] = await Promise.all([
    run(cwd, ['diff', '-z', '--raw', '--numstat', '-M', '--no-abbrev', base, head], 30_000),
    run(cwd, ['rev-list', '--count', `${base}..${head}`], GIT_LOCAL_TIMEOUT_MS).then(countOf),
    baseTip
      ? run(cwd, ['rev-list', '--count', `${head}..${baseTip}`], GIT_LOCAL_TIMEOUT_MS).then(
          countOf,
          () => null,
        )
      : Promise.resolve(null),
  ]);
  return { files: parseRawNumstat(diff), commits, behindBase };
}

/**
 * Where the checkout at `cwd` stands against PR head `head`: whether HEAD is it,
 * and commits ahead (not pushed to the PR) and behind. Null when `head` isn't in
 * the checkout or git can't say.
 */
export async function checkoutVsHead(
  cwd: string,
  head: string,
  run: RunGit = runGit,
): Promise<CheckoutVsHead | null> {
  if (!head || !(await has(cwd, head, run))) return null;
  try {
    const [sha, counts] = await Promise.all([
      run(cwd, ['rev-parse', 'HEAD'], GIT_LOCAL_TIMEOUT_MS),
      run(cwd, ['rev-list', '--left-right', '--count', `${head}...HEAD`], GIT_LOCAL_TIMEOUT_MS),
    ]);
    const [behind = 0, ahead = 0] = counts.trim().split(/\s+/).map(Number);
    return { atHead: sha.trim() === head, ahead, behind };
  } catch {
    return null;
  }
}
