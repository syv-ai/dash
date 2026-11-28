import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CommitDetail, CommitGraphData, GraphCommit } from '@shared/types';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { commitDetail, commitGraph, loadMoreCommits } from '../resources';

/* The commit graph's pages and the selected commit's detail, keyed by what they show. */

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
let detailReplies: Array<{ hash: string; resolve: (d: CommitDetail) => void }>;

beforeEach(() => {
  graphReplies = [];
  detailReplies = [];
  commitGraph.clear();
  commitDetail.clear();
  vi.stubGlobal('window', {
    electronAPI: makeElectronApiMock({
      gitGetCommitGraph: vi.fn((args: GraphArgs) => {
        const reply = later<CommitGraphData>();
        graphReplies.push({ args, resolve: reply.resolve });
        return reply.promise.then(ok);
      }),
      gitGetCommitDetail: vi.fn(({ hash }: { hash: string }) => {
        const reply = later<CommitDetail>();
        detailReplies.push({ hash, resolve: reply.resolve });
        return reply.promise.then(ok);
      }),
    }),
  });
});

describe('commitGraph', () => {
  it('a slow first page does not overwrite a newer one', async () => {
    void commitGraph.ensure('/a');
    void commitGraph.refresh('/a');
    graphReplies[1]!.resolve(page(['new']));
    await settle();
    graphReplies[0]!.resolve(page(['old']));
    await settle();
    expect(hashes(commitGraph.get('/a').data)).toEqual(['new']);
  });

  it('a slow page for the previous project never shows under the new one', async () => {
    void commitGraph.ensure('/a');
    void commitGraph.ensure('/b');
    graphReplies[1]!.resolve(page(['b1']));
    graphReplies[0]!.resolve(page(['a1']));
    await settle();
    expect(hashes(commitGraph.get('/b').data)).toEqual(['b1']);
  });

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

  it('load more for a project that is no longer shown writes nothing', async () => {
    void commitGraph.ensure('/a');
    graphReplies[0]!.resolve(page(['a1']));
    await settle();
    const more = loadMoreCommits('/a').catch(() => {});
    void commitGraph.ensure('/b');
    graphReplies[2]!.resolve(page(['b1']));
    await settle();
    graphReplies[1]!.resolve(page(['a2']));
    await more;
    expect(hashes(commitGraph.get('/b').data)).toEqual(['b1']);
  });

  it('a first page reloaded during a load more is not extended with the old pages', async () => {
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
  const detail = (hash: string) => ({ commit: { hash } }) as unknown as CommitDetail;

  it('changing focusHash drops the older detail', async () => {
    void commitDetail.ensure({ cwd: '/a', hash: 'h1' });
    void commitDetail.ensure({ cwd: '/a', hash: 'h2' });
    detailReplies[1]!.resolve(detail('h2'));
    await settle();
    detailReplies[0]!.resolve(detail('h1'));
    await settle();
    expect(commitDetail.get({ cwd: '/a', hash: 'h2' }).data?.commit.hash).toBe('h2');
  });

  it("a commit's detail is read once", async () => {
    void commitDetail.ensure({ cwd: '/a', hash: 'h1' });
    detailReplies[0]!.resolve(detail('h1'));
    await settle();
    await commitDetail.ensure({ cwd: '/a', hash: 'h1' });
    expect(detailReplies).toHaveLength(1);
  });
});
