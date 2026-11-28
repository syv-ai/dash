import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  installWindow,
  makeElectronApiMock,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';

const gh = (number: number) => ({ provider: 'github' as const, number });

async function fresh() {
  vi.resetModules();
  return import('../reviewMode');
}

let api: ReturnType<typeof makeElectronApiMock>;
beforeEach(() => {
  api = makeElectronApiMock();
  installWindow(api);
});
afterEach(() => resetWindow());

describe('review modes', () => {
  it('a task has no mode until main says or the person picks one', async () => {
    const { useReviewModes, modeOf } = await fresh();
    expect(modeOf('t1')).toBeUndefined();
    useReviewModes.getState().settle('t1', null, useReviewModes.getState().ask('t1'));
    expect(modeOf('t1')).toBeNull();
  });

  it('setMode shows the mode at once and saves it behind; null exits', async () => {
    const { useReviewModes, modeOf } = await fresh();
    useReviewModes.getState().setMode('t1', gh(4));
    expect(modeOf('t1')).toEqual(gh(4));
    expect(api.prReviewSetMode).toHaveBeenCalledWith({ taskId: 't1', pr: gh(4) });
    useReviewModes.getState().setMode('t1', null);
    expect(modeOf('t1')).toBeNull();
    expect(api.prReviewSetMode).toHaveBeenLastCalledWith({ taskId: 't1', pr: null });
  });

  it("main's answer to an ask made before a setMode is dropped; one made after is taken", async () => {
    const { useReviewModes, modeOf } = await fresh();
    const { ask, settle, setMode } = useReviewModes.getState();
    const before = ask('t1');
    setMode('t1', gh(4));
    settle('t1', null, before);
    expect(modeOf('t1')).toEqual(gh(4));
    // Main ends the mode (its PR merged): asked after the change, so it holds.
    settle('t1', null, ask('t1'));
    expect(modeOf('t1')).toBeNull();
  });

  it("a setMode for one task does not drop another task's answer", async () => {
    const { useReviewModes, modeOf } = await fresh();
    const { ask, settle, setMode } = useReviewModes.getState();
    const asked = ask('t1');
    setMode('t2', gh(4));
    settle('t1', gh(9), asked);
    expect(modeOf('t1')).toEqual(gh(9));
  });

  it('the same mode again tells no subscriber', async () => {
    const { useReviewModes } = await fresh();
    const { ask, settle } = useReviewModes.getState();
    settle('t1', gh(4), ask('t1'));
    const heard = vi.fn();
    const stop = useReviewModes.subscribe(heard);
    settle('t1', { ...gh(4) }, ask('t1'));
    expect(heard).not.toHaveBeenCalled();
    settle('t1', gh(5), ask('t1'));
    expect(heard).toHaveBeenCalledTimes(1);
    stop();
  });

  it('a save that fails is swallowed: the mode stays as picked (R6 is 10.3)', async () => {
    api.prReviewSetMode = vi.fn(() => Promise.reject(new Error('db locked')));
    const { useReviewModes, modeOf } = await fresh();
    useReviewModes.getState().setMode('t1', gh(4));
    await Promise.resolve();
    expect(modeOf('t1')).toEqual(gh(4));
  });
});
