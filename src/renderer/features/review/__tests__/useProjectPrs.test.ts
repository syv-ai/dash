import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, unmountAll } from '@renderer/platform/__tests__/helpers/hookHarness';

vi.mock(
  'react',
  async () => (await import('@renderer/platform/__tests__/helpers/hookHarness')).fakeReact,
);

const s = await vi.hoisted(async () => {
  const { createStore } = await import('zustand/vanilla');
  const { harnessedStore } = await import('@renderer/platform/__tests__/helpers/hookHarness');
  const loadList = vi.fn(async (_projectId: string) => {});
  const loadDetails = vi.fn(
    async (_p: string, _n: number, _u: string | null) =>
      ({ ok: true }) as { ok: true } | { ok: false; error: string },
  );
  return {
    loadList,
    loadDetails,
    useProjectPrs: harnessedStore(
      createStore(() => ({
        lists: {} as Record<string, { prs: unknown[] | null }>,
        details: {} as Record<string, unknown>,
        loadList,
        loadDetails,
      })),
    ),
    useProjects: harnessedStore(
      createStore(() => ({
        projects: [] as Array<{ id: string; isGitRepo: boolean }>,
        tasksByProject: {} as Record<string, unknown[]>,
      })),
    ),
  };
});

vi.mock('../projectPrsStore', () => ({
  useProjectPrs: s.useProjectPrs,
  prDetailsOf: (projectId: string, number: number) => (st: { details: Record<string, unknown> }) =>
    st.details[`${projectId}:${number}`] ?? null,
}));
vi.mock('@renderer/state/projects/projectsStore', () => ({
  useProjects: s.useProjects,
  selectProjectHasGit: (
    st: { projects: Array<{ id: string; isGitRepo: boolean }> },
    id: string | undefined,
  ) => st.projects.find((p) => p.id === id)?.isGitRepo ?? true,
}));

const { useProjectPrList, usePrDetails } = await import('../useProjectPrs');

type Shown = { pr: { number: number; updatedAt: string } | null };

const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  s.loadList.mockClear();
  s.loadDetails.mockClear();
  s.useProjectPrs.setState({ lists: {}, details: {} });
  s.useProjects.setState({ projects: [{ id: 'p1', isGitRepo: true }], tasksByProject: {} });
});
afterEach(() => unmountAll());

describe('useProjectPrList', () => {
  it('lists the project’s PRs when shown, and again for another project', () => {
    const h = renderHook((p: { id: string }) => useProjectPrList(p.id), { id: 'p1' });
    expect(s.loadList).toHaveBeenCalledWith('p1');
    h.rerender({ id: 'p2' });
    expect(s.loadList).toHaveBeenLastCalledWith('p2');
  });

  it('asks nothing for a plain folder', () => {
    s.useProjects.setState({ projects: [{ id: 'p1', isGitRepo: false }] });
    renderHook(() => useProjectPrList('p1'));
    expect(s.loadList).not.toHaveBeenCalled();
  });

  it('groups are null until listed and on a forge with no provider', () => {
    const h = renderHook(() => useProjectPrList('p1'));
    expect(h.result.groups).toBeNull();
    s.useProjectPrs.setState({ lists: { p1: { prs: null } } });
    expect(h.result.listing).toEqual({ prs: null });
    expect(h.result.groups).toBeNull();
    s.useProjectPrs.setState({ lists: { p1: { prs: [] } } });
    expect(h.result.groups).not.toBeNull();
  });

  it('reload lists again', async () => {
    const h = renderHook(() => useProjectPrList('p1'));
    await h.result.reload();
    expect(s.loadList).toHaveBeenCalledTimes(2);
  });
});

describe('usePrDetails', () => {
  it('fetches while a PR is given, and again when its updatedAt moves', () => {
    const h = renderHook(
      (p: { pr: { number: number; updatedAt: string } | null }) => usePrDetails('p1', p.pr),
      { pr: null } as Shown,
    );
    expect(s.loadDetails).not.toHaveBeenCalled();
    h.rerender({ pr: { number: 3, updatedAt: 'a' } });
    expect(s.loadDetails).toHaveBeenCalledWith('p1', 3, 'a');
    h.rerender({ pr: { number: 3, updatedAt: 'a' } });
    expect(s.loadDetails).toHaveBeenCalledTimes(1);
    h.rerender({ pr: { number: 3, updatedAt: 'b' } });
    expect(s.loadDetails).toHaveBeenCalledTimes(2);
  });

  it('reads the stored details and names a failed fetch, clearing it on success', async () => {
    s.useProjectPrs.setState({ details: { 'p1:3': { body: 'x' } } });
    s.loadDetails.mockResolvedValueOnce({ ok: false, error: 'rate limited' });
    const h = renderHook((p: { u: string }) => usePrDetails('p1', { number: 3, updatedAt: p.u }), {
      u: 'a',
    });
    expect(h.result.details).toEqual({ body: 'x' });
    await settle();
    expect(h.result.error).toBe('rate limited');
    h.rerender({ u: 'b' });
    await settle();
    expect(h.result.error).toBeNull();
  });

  it('an answer for a PR no longer shown is dropped', async () => {
    let answer!: (r: { ok: false; error: string }) => void;
    s.loadDetails.mockReturnValueOnce(new Promise((r) => (answer = r)));
    const h = renderHook(
      (p: { pr: { number: number; updatedAt: string } | null }) => usePrDetails('p1', p.pr),
      { pr: { number: 3, updatedAt: 'a' } } as Shown,
    );
    h.rerender({ pr: null });
    answer({ ok: false, error: 'late' });
    await settle();
    expect(h.result.error).toBeNull();
  });
});
