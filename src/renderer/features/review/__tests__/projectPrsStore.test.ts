import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  makeElectronApiMock,
  installWindow,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
import type { PrDetails, RelevantPr } from '@shared/types';

const details = (title: string) => ({ number: 4, title, threads: [] }) as unknown as PrDetails;

async function freshStore() {
  vi.resetModules();
  return await import('../projectPrsStore');
}

describe('projectPrsStore.loadDetails', () => {
  let api: ReturnType<typeof makeElectronApiMock>;
  beforeEach(() => {
    api = makeElectronApiMock();
    installWindow(api);
  });
  afterEach(() => resetWindow());

  it("fetches a project PR's details once per update time", async () => {
    api.prDetails = vi.fn(() => Promise.resolve({ success: true, data: details('a') }));
    const { useProjectPrs, prDetailsOf } = await freshStore();
    const load = useProjectPrs.getState().loadDetails;
    expect(await load('p1', 4, 'T1')).toEqual({ ok: true, details: details('a') });
    expect(api.prDetails).toHaveBeenCalledWith({ projectId: 'p1', number: 4 });
    await load('p1', 4, 'T1');
    expect(api.prDetails).toHaveBeenCalledTimes(1);
    await load('p1', 4, 'T2');
    expect(api.prDetails).toHaveBeenCalledTimes(2);
    await load('p2', 4, 'T2');
    expect(api.prDetails).toHaveBeenCalledTimes(3);
    expect(prDetailsOf('p1', 4)(useProjectPrs.getState())).toEqual(details('a'));
  });

  it('fetches again each time the update time is unknown, sharing one under way', async () => {
    api.prDetails = vi.fn(() => Promise.resolve({ success: true, data: details('a') }));
    const { useProjectPrs } = await freshStore();
    const load = useProjectPrs.getState().loadDetails;
    await Promise.all([load('p1', 4, null), load('p1', 4, null)]);
    expect(api.prDetails).toHaveBeenCalledTimes(1);
    await load('p1', 4, null);
    expect(api.prDetails).toHaveBeenCalledTimes(2);
  });

  it("keeps the newer ask's details when an older answer lands after it", async () => {
    let answerOld: (v: unknown) => void = () => {};
    api.prDetails = vi
      .fn()
      .mockImplementationOnce(() => new Promise((r) => (answerOld = r)))
      .mockImplementationOnce(() => Promise.resolve({ success: true, data: details('new') }));
    const { useProjectPrs, prDetailsOf } = await freshStore();
    const load = useProjectPrs.getState().loadDetails;
    const old = load('p1', 4, 'T1');
    await load('p1', 4, 'T2');
    answerOld({ success: true, data: details('old') });
    // The older ask is superseded (9.2): it answers with the newer details too.
    expect(await old).toEqual({ ok: true, details: details('new') });
    expect(prDetailsOf('p1', 4)(useProjectPrs.getState())?.title).toBe('new');
  });

  it('keeps the last details when a fetch fails, and says why', async () => {
    api.prDetails = vi
      .fn()
      .mockResolvedValueOnce({ success: true, data: details('a') })
      .mockResolvedValueOnce({ success: false, error: 'offline' });
    const { useProjectPrs, prDetailsOf } = await freshStore();
    const load = useProjectPrs.getState().loadDetails;
    await load('p1', 4, 'T1');
    expect(await load('p1', 4, 'T2')).toEqual({ ok: false, error: 'offline' });
    expect(prDetailsOf('p1', 4)(useProjectPrs.getState())).toEqual(details('a'));
  });
});

describe('projectPrsStore.loadList', () => {
  let api: ReturnType<typeof makeElectronApiMock>;
  beforeEach(() => {
    api = makeElectronApiMock();
    installWindow(api);
  });
  afterEach(() => resetWindow());

  const listed = [{ number: 4 }] as RelevantPr[];

  it("lists a project's open PRs, sharing a listing under way", async () => {
    api.prListProject = vi.fn(() => Promise.resolve({ success: true, data: listed }));
    const { useProjectPrs } = await freshStore();
    const { loadList } = useProjectPrs.getState();
    await Promise.all([loadList('p1'), loadList('p1')]);
    expect(api.prListProject).toHaveBeenCalledTimes(1);
    expect(api.prListProject).toHaveBeenCalledWith({ projectId: 'p1' });
    expect(useProjectPrs.getState().lists.p1).toEqual({ prs: listed, error: null });
  });

  it('says a forge without a provider has no PRs to list', async () => {
    api.prListProject = vi.fn(() => Promise.resolve({ success: true, data: null }));
    const { useProjectPrs } = await freshStore();
    await useProjectPrs.getState().loadList('p1');
    expect(useProjectPrs.getState().lists.p1).toEqual({ prs: null, error: null });
  });

  it('keeps the last listing when one fails, and says why', async () => {
    api.prListProject = vi
      .fn()
      .mockResolvedValueOnce({ success: true, data: listed })
      .mockResolvedValueOnce({ success: false, error: 'gh: not logged in' });
    const { useProjectPrs } = await freshStore();
    const { loadList } = useProjectPrs.getState();
    await loadList('p1');
    await loadList('p1');
    expect(useProjectPrs.getState().lists.p1).toEqual({ prs: listed, error: 'gh: not logged in' });
  });
});
