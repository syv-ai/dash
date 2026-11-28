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

  it('a save that fails puts the mode back at once, with one toast (R6)', async () => {
    api.prReviewSetMode = vi.fn(() => Promise.resolve({ success: false, error: 'db locked' }));
    const { useReviewModes, modeOf } = await fresh();
    const { attachToastHost } = await import('@renderer/platform');
    const toasts: unknown[] = [];
    attachToastHost((command) => toasts.push(command));
    const { ask, settle, setMode } = useReviewModes.getState();
    settle('t1', null, ask('t1'));
    setMode('t1', gh(4));
    expect(modeOf('t1')).toEqual(gh(4));
    await vi.waitFor(() => expect(modeOf('t1')).toBeNull());
    expect(toasts).toEqual([
      {
        type: 'show',
        toast: expect.objectContaining({
          kind: 'error',
          title: 'Could not save review mode',
          description: 'Still out of review mode: db locked',
          action: expect.objectContaining({ label: 'Retry' }),
        }),
      },
    ]);
  });

  it("the failed save's Retry asks for the same mode again", async () => {
    api.prReviewSetMode = vi
      .fn()
      .mockResolvedValueOnce({ success: false, error: 'db locked' })
      .mockResolvedValue({ success: true });
    const { useReviewModes, modeOf } = await fresh();
    const { attachToastHost } = await import('@renderer/platform');
    const toasts: { toast?: { action?: { onClick: () => void } } }[] = [];
    attachToastHost((command) => toasts.push(command as never));
    useReviewModes.getState().setMode('t1', gh(4));
    await vi.waitFor(() => expect(modeOf('t1')).toBeNull());
    toasts[0]!.toast!.action!.onClick();
    expect(modeOf('t1')).toEqual(gh(4));
    expect(api.prReviewSetMode).toHaveBeenLastCalledWith({ taskId: 't1', pr: gh(4) });
    await new Promise((r) => setTimeout(r, 0));
    expect(modeOf('t1')).toEqual(gh(4));
    expect(toasts).toHaveLength(1);
  });

  it('a failed exit says the task is still in review mode', async () => {
    const { useReviewModes, modeOf } = await fresh();
    const { attachToastHost } = await import('@renderer/platform');
    const toasts: unknown[] = [];
    attachToastHost((command) => toasts.push(command));
    const { ask, settle, setMode } = useReviewModes.getState();
    settle('t1', gh(4), ask('t1'));
    api.prReviewSetMode = vi.fn(() => Promise.reject(new Error('db locked')));
    setMode('t1', null);
    await vi.waitFor(() => expect(modeOf('t1')).toEqual(gh(4)));
    expect(toasts).toEqual([
      {
        type: 'show',
        toast: expect.objectContaining({ description: 'Still in review mode: db locked' }),
      },
    ]);
  });

  it('a save that throws inside the call ends the same way: what entering showed first, then the way back', async () => {
    api.prReviewSetMode = vi.fn(() => {
      throw new Error('bridge gone');
    });
    const { useReviewModes, modeOf } = await fresh();
    const { ask, settle, setMode, attach } = useReviewModes.getState();
    settle('t1', null, ask('t1'));
    const surface = fakeSurface();
    attach('t1', surface);
    surface.calls.length = 0;
    setMode('t1', gh(4));
    expect(modeOf('t1')).toBeNull();
    expect(surface.calls).toEqual([
      ['showSegment', 'enter', null],
      ['showPr', 4, null],
      ['showWorking', true],
      ['showSegment', 'exit', null],
    ]);
    expect(surface.signals[0]!.aborted).toBe(true);
  });

  it('a failed exit puts the task back in the PR main still holds (R6)', async () => {
    const { useReviewModes, modeOf } = await fresh();
    const { ask, settle, setMode, attach } = useReviewModes.getState();
    settle('t1', gh(4), ask('t1'));
    const surface = fakeSurface();
    attach('t1', surface);
    surface.calls.length = 0;
    api.prReviewSetMode = vi.fn(() => Promise.reject(new Error('db locked')));
    setMode('t1', null);
    expect(modeOf('t1')).toBeNull();
    await vi.waitFor(() => expect(modeOf('t1')).toEqual(gh(4)));
    expect(surface.calls).toEqual([
      ['showWorking', true],
      ['showSegment', 'exit', null],
      ['showSegment', 'enter', null],
      ['showPr', 4, null],
    ]);
  });

  it("an earlier save failing after a later change changes nothing: the later one's outcome decides", async () => {
    const { useReviewModes, modeOf } = await fresh();
    const { attachToastHost } = await import('@renderer/platform');
    const toasts: unknown[] = [];
    attachToastHost((command) => toasts.push(command));
    let fail!: (error: Error) => void;
    api.prReviewSetMode = vi
      .fn()
      .mockReturnValueOnce(new Promise((_, reject) => (fail = reject)))
      .mockResolvedValue({ success: true });
    useReviewModes.getState().setMode('t1', gh(4));
    useReviewModes.getState().setMode('t1', gh(5));
    fail(new Error('db locked'));
    await new Promise((r) => setTimeout(r, 0));
    expect(modeOf('t1')).toEqual(gh(5));
    expect(toasts).toEqual([]);
  });
});

/** A task's sidebar and editor, recording what review mode asks of them. */
function fakeSurface() {
  const calls: unknown[][] = [];
  const signals: AbortSignal[] = [];
  return {
    calls,
    signals,
    showPr: (pr: { number: number }, at: unknown, signal: AbortSignal) => {
      calls.push(['showPr', pr.number, at]);
      signals.push(signal);
    },
    showWorking: (ended: boolean) => void calls.push(['showWorking', ended]),
    showSegment: (on: string, landOn: unknown) => void calls.push(['showSegment', on, landOn]),
  };
}

describe("review mode's surface", () => {
  it('attaching brings it in line with the mode: the PR in review mode, never a PR out of it', async () => {
    const { useReviewModes } = await fresh();
    const { ask, settle, attach } = useReviewModes.getState();
    const normal = fakeSurface();
    attach('t1', normal);
    expect(normal.calls).toEqual([['showWorking', false]]);
    settle('t2', gh(4), ask('t2'));
    const reviewing = fakeSurface();
    attach('t2', reviewing);
    expect(reviewing.calls).toEqual([['showPr', 4, null]]);
  });

  it('entering shows Overview or the view asked for, then the PR; exiting applies the exit rule', async () => {
    const { useReviewModes } = await fresh();
    const { setMode, attach } = useReviewModes.getState();
    const surface = fakeSurface();
    attach('t1', surface);
    surface.calls.length = 0;
    setMode('t1', gh(4), 'files');
    setMode('t1', null);
    setMode('t1', gh(4));
    expect(surface.calls).toEqual([
      ['showSegment', 'enter', 'files'],
      ['showPr', 4, null],
      ['showWorking', true],
      ['showSegment', 'exit', null],
      ['showSegment', 'enter', null],
      ['showPr', 4, null],
    ]);
  });

  it('enter then exit before the mode is saved ends off, the saves sent in order', async () => {
    const { useReviewModes, modeOf } = await fresh();
    useReviewModes.getState().setMode('t1', gh(4));
    useReviewModes.getState().setMode('t1', null);
    expect(modeOf('t1')).toBeNull();
    expect(api.prReviewSetMode).toHaveBeenNthCalledWith(1, { taskId: 't1', pr: gh(4) });
    expect(api.prReviewSetMode).toHaveBeenNthCalledWith(2, { taskId: 't1', pr: null });
    expect(api.prReviewSetMode).toHaveBeenCalledTimes(2);
  });

  it('entering another PR shows it, and the view asked for if one was (R5)', async () => {
    const { useReviewModes } = await fresh();
    const { setMode, attach } = useReviewModes.getState();
    setMode('t1', gh(4));
    const surface = fakeSurface();
    attach('t1', surface);
    surface.calls.length = 0;
    setMode('t1', gh(5), 'threads');
    setMode('t1', gh(6));
    expect(surface.calls).toEqual([
      ['showSegment', 'enter', 'threads'],
      ['showPr', 5, null],
      ['showPr', 6, null],
    ]);
  });

  it('entering the PR it is in changes nothing, but for a view asked for', async () => {
    const { useReviewModes } = await fresh();
    const { setMode, attach } = useReviewModes.getState();
    setMode('t1', gh(4));
    const surface = fakeSurface();
    attach('t1', surface);
    surface.calls.length = 0;
    setMode('t1', gh(4));
    setMode('t1', gh(4), 'history');
    expect(surface.calls).toEqual([['showSegment', 'enter', 'history']]);
    expect(api.prReviewSetMode).toHaveBeenCalledTimes(1);
  });

  it('main starting, moving and ending the mode moves the surface as the person would', async () => {
    const { useReviewModes } = await fresh();
    const { ask, settle, attach } = useReviewModes.getState();
    const surface = fakeSurface();
    attach('t1', surface);
    surface.calls.length = 0;
    settle('t1', null, ask('t1'));
    expect(surface.calls).toEqual([]);
    settle('t1', gh(4), ask('t1'));
    settle('t1', gh(5), ask('t1'));
    settle('t1', null, ask('t1'));
    expect(surface.calls).toEqual([
      ['showSegment', 'enter', null],
      ['showPr', 4, null],
      ['showPr', 5, null],
      ['showWorking', true],
      ['showSegment', 'exit', null],
    ]);
    expect(api.prReviewSetMode).not.toHaveBeenCalled();
  });

  it("the mode PR's range moving re-points the editor there; in normal mode it moves nothing", async () => {
    const { useReviewModes } = await fresh();
    const { setMode, headMoved, attach } = useReviewModes.getState();
    const surface = fakeSurface();
    attach('t1', surface);
    surface.calls.length = 0;
    headMoved('t1', { base: 'b', head: 'h1' });
    expect(surface.calls).toEqual([]);
    setMode('t1', gh(4));
    surface.calls.length = 0;
    headMoved('t1', { base: 'b', head: 'h2' });
    expect(surface.calls).toEqual([['showPr', 4, { base: 'b', head: 'h2' }]]);
  });

  it('a PR view asked for is called off once the mode ends, moves to another PR, or the surface detaches (R1)', async () => {
    const { useReviewModes } = await fresh();
    const { setMode, attach } = useReviewModes.getState();
    const surface = fakeSurface();
    const detach = attach('t1', surface);
    setMode('t1', gh(4));
    expect(surface.signals[0]!.aborted).toBe(false);
    setMode('t1', null);
    expect(surface.signals[0]!.aborted).toBe(true);
    setMode('t1', gh(4));
    setMode('t1', gh(5));
    expect(surface.signals.map((s) => s.aborted)).toEqual([true, true, false]);
    detach();
    expect(surface.signals[2]!.aborted).toBe(true);
  });

  it('reconciling shows what the mode wants again: the PR in review mode, never a PR out of it', async () => {
    const { useReviewModes } = await fresh();
    const { setMode, reconcile, attach } = useReviewModes.getState();
    const surface = fakeSurface();
    attach('t1', surface);
    surface.calls.length = 0;
    reconcile('t1');
    setMode('t1', gh(4));
    surface.calls.length = 0;
    reconcile('t1');
    expect(surface.calls).toEqual([['showPr', 4, null]]);
  });

  it('a detached surface is asked nothing more', async () => {
    const { useReviewModes } = await fresh();
    const { setMode, attach } = useReviewModes.getState();
    const surface = fakeSurface();
    attach('t1', surface)();
    surface.calls.length = 0;
    setMode('t1', gh(4));
    expect(surface.calls).toEqual([]);
  });
});
