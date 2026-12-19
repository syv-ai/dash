import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CommitDetail, CommitGraphData, GraphCommit } from '@shared/git';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { commitDetail, commitGraph, loadMoreCommits } from '../resources';

/* The commit graph's pages: load more against the first page it extends. A
 * commit's detail: under its own selection. */

function later<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}
const ok = <T>(data: T) => ({ success: true as const, data });
const settle = () => new Promise((r) => setTimeout(r, 0));

const row = (hash: string) => ({ commit: { hash }, laneColor: 0 }) as unknown as GraphCommit;
const page = (hashes: string[], totalCount = 10, maxLanes = 1): CommitGraphData => ({
  commits: hashes.map(row),
  totalCount,
  maxLanes,
});
const hashes = (data: CommitGraphData | undefined) => data?.commits.map((c) => c.commit.hash);

type GraphArgs = { cwd: string; skip?: number };
let graphReplies: Array<{ args: GraphArgs; resolve: (d: CommitGraphData) => void }>;
type DetailArgs = { cwd: string; hash: string };
let detailReplies: Array<{ args: DetailArgs; resolve: (d: CommitDetail) => void }>;

beforeEach(() => {
  graphReplies = [];
  detailReplies = [];
  commitGraph.clear();
  commitDetail.clear();
  vi.stubGlobal('window', {
    electronAPI: makeElectronApiMock({
      'git:getCommitGraph': vi.fn((args: GraphArgs) => {
        const reply = later<CommitGraphData>();
        graphReplies.push({ args, resolve: reply.resolve });
        return reply.promise.then(ok);
      }),
      'git:getCommitDetail': vi.fn((args: DetailArgs) => {
        const reply = later<CommitDetail>();
        detailReplies.push({ args, resolve: reply.resolve });
        return reply.promise.then(ok);
      }),
    }),
  });
});

describe('commitGraph', () => {
  it('load more appends the next page after the ones shown', async () => {
    void commitGraph.ensure('/a');
    graphReplies[0]!.resolve(page(['a1', 'a2'], 3));
    await settle();
    const more = loadMoreCommits('/a');
    expect(graphReplies[1]!.args.skip).toBe(2);
    graphReplies[1]!.resolve(page(['a3'], 3, 2));
    await more;
    expect(commitGraph.get('/a').data).toMatchObject({ totalCount: 3, maxLanes: 2 });
    expect(hashes(commitGraph.get('/a').data)).toEqual(['a1', 'a2', 'a3']);
  });

  it('a first page reloaded during a load more is not extended with the old pages (#84)', async () => {
    void commitGraph.ensure('/a');
    graphReplies[0]!.resolve(page(['a1']));
    await settle();
    const more = loadMoreCommits('/a').catch(() => {});
    void commitGraph.refresh('/a');
    graphReplies[2]!.resolve(page(['fresh']));
    await settle();
    graphReplies[1]!.resolve(page(['a2']));
    await more;
    expect(hashes(commitGraph.get('/a').data)).toEqual(['fresh']);
  });
});

describe('commitDetail', () => {
  const detailOf = (hash: string) => ({ hash, files: [] }) as unknown as CommitDetail;

  it('changing the selected commit drops the older detail (#85)', async () => {
    // The graph view reads the detail keyed by its selection: A, then B.
    const a = { cwd: '/a', hash: 'aaa' };
    const b = { cwd: '/a', hash: 'bbb' };
    const releaseA = commitDetail.subscribe(a, () => {});
    const releaseB = commitDetail.subscribe(b, () => {});
    releaseA();

    // B's detail lands, then A's slower one.
    detailReplies.find((r) => r.args.hash === 'bbb')?.resolve(detailOf('bbb'));
    await settle();
    detailReplies.find((r) => r.args.hash === 'aaa')?.resolve(detailOf('aaa'));
    await settle();

    expect(commitDetail.get(b).data).toEqual(detailOf('bbb'));
    releaseB();
  });
});
