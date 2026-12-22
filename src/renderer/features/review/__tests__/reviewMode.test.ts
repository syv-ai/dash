import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  installWindow,
  makeElectronApiMock,
  resetWindow,
} from '@renderer/platform/__tests__/helpers/electronApiMock';
// Transforms the graph at collection, which no test's timeout bounds.
import '../reviewMode';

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
    expect(api['prReview:setMode']).toHaveBeenCalledWith({ taskId: 't1', pr: gh(4) });
    useReviewModes.getState().setMode('t1', null);
    expect(modeOf('t1')).toBeNull();
    expect(api['prReview:setMode']).toHaveBeenLastCalledWith({ taskId: 't1', pr: null });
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

  it('a save that fails puts the mode back at once, with one toast', async () => {
    api['prReview:setMode'] = vi.fn(() => Promise.resolve({ success: false, error: 'db locked' }));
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
    api['prReview:setMode'] = vi
      .fn()
      .mockResolvedValueOnce({ success: false, error: 'db locked' })
      .mockResolvedValue({ success: true });
    const { useReviewModes, modeOf } = await fresh();
    const { attachToastHost } = await import('@renderer/platform');
    const toasts: { type: string; toast?: { action?: { onClick: () => void } } }[] = [];
    attachToastHost((command) => toasts.push(command as never));
    const { ask, settle, setMode } = useReviewModes.getState();
    settle('t1', null, ask('t1'));
    setMode('t1', gh(4));
    await vi.waitFor(() => expect(modeOf('t1')).toBeNull());
    toasts[0]!.toast!.action!.onClick();
    expect(modeOf('t1')).toEqual(gh(4));
    expect(api['prReview:setMode']).toHaveBeenLastCalledWith({ taskId: 't1', pr: gh(4) });
    await new Promise((r) => setTimeout(r, 0));
    expect(modeOf('t1')).toEqual(gh(4));
    expect(toasts.map((t) => t.type)).toEqual(['show', 'dismiss']);
  });

  it('a Retry after a later change does nothing: that change stands', async () => {
    api['prReview:setMode'] = vi
      .fn()
      .mockResolvedValueOnce({ success: false, error: 'db locked' })
      .mockResolvedValue({ success: true });
    const { useReviewModes, modeOf } = await fresh();
    const { attachToastHost } = await import('@renderer/platform');
    const toasts: { toast?: { action?: { onClick: () => void } } }[] = [];
    attachToastHost((command) => toasts.push(command as never));
    const { ask, settle, setMode } = useReviewModes.getState();
    settle('t1', null, ask('t1'));
    setMode('t1', gh(4));
    await vi.waitFor(() => expect(modeOf('t1')).toBeNull());
    setMode('t1', gh(5));
    toasts[0]!.toast!.action!.onClick();
    expect(modeOf('t1')).toEqual(gh(5));
    expect(api['prReview:setMode']).toHaveBeenCalledTimes(2);
  });

  it('one toast per task: a later failure replaces it, a later change dismisses it', async () => {
    api['prReview:setMode'] = vi
      .fn()
      .mockResolvedValueOnce({ success: false, error: 'db locked' })
      .mockResolvedValueOnce({ success: false, error: 'still locked' })
      .mockResolvedValue({ success: true });
    const { useReviewModes, modeOf } = await fresh();
    const { attachToastHost } = await import('@renderer/platform');
    const toasts: { type: string; id?: string; toast?: { id: string } }[] = [];
    attachToastHost((command) => toasts.push(command as never));
    const { ask, settle, setMode } = useReviewModes.getState();
    settle('t1', null, ask('t1'));
    setMode('t1', gh(4));
    await vi.waitFor(() => expect(toasts).toHaveLength(1));
    setMode('t1', gh(5));
    await vi.waitFor(() => expect(modeOf('t1')).toBeNull());
    setMode('t1', null);
    setMode('t1', gh(6));
    const id = toasts[0]!.toast!.id;
    expect(toasts).toEqual([
      { type: 'show', toast: expect.objectContaining({ id }) },
      { type: 'dismiss', id },
      {
        type: 'show',
        toast: expect.objectContaining({
          id,
          description: 'Still out of review mode: still locked',
        }),
      },
      { type: 'dismiss', id },
    ]);
  });

  it("names the task when it isn't the one shown", async () => {
    api['prReview:setMode'] = vi.fn(() => Promise.resolve({ success: false, error: 'db locked' }));
    const { useReviewModes } = await fresh();
    const { attachToastHost } = await import('@renderer/platform');
    const { useProjects } = await import('@renderer/state/projects');
    useProjects.setState({
      tasksByProject: { p1: [{ id: 't1', name: 'Fix login' } as never] },
      activeTaskId: 't2',
    });
    const toasts: unknown[] = [];
    attachToastHost((command) => toasts.push(command));
    const { ask, settle, setMode } = useReviewModes.getState();
    settle('t1', null, ask('t1'));
    setMode('t1', gh(4));
    await vi.waitFor(() =>
      expect(toasts).toEqual([
        {
          type: 'show',
          toast: expect.objectContaining({
            description: 'Fix login is still out of review mode: db locked',
          }),
        },
      ]),
    );
  });

  it('a save failing before main said what it holds leaves the mode unknown, and asks main again', async () => {
    api['prReview:setMode'] = vi.fn(() => Promise.resolve({ success: false, error: 'db locked' }));
    const { useReviewModes, modeOf } = await fresh();
    const { attachToastHost } = await import('@renderer/platform');
    const toasts: unknown[] = [];
    attachToastHost((command) => toasts.push(command));
    const asked = vi.fn();
    const { setMode, askWith, attach } = useReviewModes.getState();
    askWith(asked);
    const surface = fakeSurface();
    attach('t1', surface);
    surface.calls.length = 0;
    setMode('t1', gh(4));
    await vi.waitFor(() => expect(asked).toHaveBeenCalledWith('t1'));
    expect(modeOf('t1')).toBeUndefined();
    expect(surface.calls.slice(-2)).toEqual([
      ['showWorking', true],
      ['showSidebarView', 'exit', null],
    ]);
    expect(toasts).toEqual([
      { type: 'show', toast: expect.objectContaining({ description: 'db locked' }) },
    ]);
  });

  it('an event whose effect throws holds up no later event, for any task', async () => {
    const { useReviewModes, modeOf } = await fresh();
    const { ask, settle, setMode, attach } = useReviewModes.getState();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    let thrown = false;
    attach('t1', {
      ...fakeSurface(),
      showPr: () => {
        if (thrown) return;
        thrown = true;
        throw new Error('pane gone');
      },
    });
    setMode('t1', gh(4));
    setMode('t2', gh(5));
    settle('t3', gh(6), ask('t3'));
    expect(modeOf('t2')).toEqual(gh(5));
    expect(modeOf('t3')).toEqual(gh(6));
    expect(logged).toHaveBeenCalledTimes(1);
    logged.mockRestore();
  });

  it("an effect that throws keeps none of the event's others from running", async () => {
    const { useReviewModes } = await fresh();
    const { setMode, attach } = useReviewModes.getState();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const surface = fakeSurface();
    attach('t1', {
      ...surface,
      showSidebarView: () => {
        throw new Error('sidebar gone');
      },
    });
    surface.calls.length = 0;
    setMode('t1', gh(4));
    expect(api['prReview:setMode']).toHaveBeenCalledWith({ taskId: 't1', pr: gh(4) });
    expect(surface.calls).toEqual([['showPr', 4, null]]);
    expect(logged).toHaveBeenCalledTimes(1);
    logged.mockRestore();
  });

  it("main moving the mode closes a failed save's toast, and its Retry does nothing", async () => {
    api['prReview:setMode'] = vi.fn(() => Promise.resolve({ success: false, error: 'db locked' }));
    const { useReviewModes, modeOf } = await fresh();
    const { attachToastHost } = await import('@renderer/platform');
    const toasts: { type: string; toast?: { action?: { onClick: () => void } } }[] = [];
    attachToastHost((command) => toasts.push(command as never));
    const { ask, settle, setMode } = useReviewModes.getState();
    settle('t1', gh(4), ask('t1'));
    setMode('t1', null);
    await vi.waitFor(() => expect(toasts).toHaveLength(1));
    expect(modeOf('t1')).toEqual(gh(4));
    // The PR merged: main ends the mode.
    settle('t1', null, ask('t1'));
    expect(toasts.map((t) => t.type)).toEqual(['show', 'dismiss']);
    toasts[0]!.toast!.action!.onClick();
    expect(modeOf('t1')).toBeNull();
    expect(api['prReview:setMode']).toHaveBeenCalledTimes(1);
  });

  it('a failed exit says the task is still in review mode', async () => {
    const { useReviewModes, modeOf } = await fresh();
    const { attachToastHost } = await import('@renderer/platform');
    const toasts: unknown[] = [];
    attachToastHost((command) => toasts.push(command));
    const { ask, settle, setMode } = useReviewModes.getState();
    settle('t1', gh(4), ask('t1'));
    api['prReview:setMode'] = vi.fn(() => Promise.reject(new Error('db locked')));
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
    api['prReview:setMode'] = vi.fn(() => {
      throw new Error('bridge gone');
    });
    const { useReviewModes, modeOf } = await fresh();
    const { ask, settle, setMode, attach } = useReviewModes.getState();
    settle('t1', null, ask('t1'));
    const surface = fakeSurface();
    attach('t1', surface);
    surface.calls.length = 0;
    setMode('t1', gh(4));
    await vi.waitFor(() => expect(modeOf('t1')).toBeNull());
    expect(surface.calls).toEqual([
      ['showSidebarView', 'enter', null],
      ['showPr', 4, null],
      ['showWorking', true],
      ['showSidebarView', 'exit', null],
    ]);
    expect(surface.signals[0]!.aborted).toBe(true);
  });

  it('a failed exit puts the task back in the PR main still holds', async () => {
    const { useReviewModes, modeOf } = await fresh();
    const { ask, settle, setMode, attach } = useReviewModes.getState();
    settle('t1', gh(4), ask('t1'));
    const surface = fakeSurface();
    attach('t1', surface);
    surface.calls.length = 0;
    api['prReview:setMode'] = vi.fn(() => Promise.reject(new Error('db locked')));
    setMode('t1', null);
    expect(modeOf('t1')).toBeNull();
    await vi.waitFor(() => expect(modeOf('t1')).toEqual(gh(4)));
    expect(surface.calls).toEqual([
      ['showWorking', true],
      ['showSidebarView', 'exit', null],
      ['showSidebarView', 'enter', null],
      ['showPr', 4, null],
    ]);
  });

  it("an earlier save failing after a later change changes nothing: the later one's outcome decides", async () => {
    const { useReviewModes, modeOf } = await fresh();
    const { attachToastHost } = await import('@renderer/platform');
    const toasts: unknown[] = [];
    attachToastHost((command) => toasts.push(command));
    let fail!: (error: Error) => void;
    api['prReview:setMode'] = vi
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
    showPr: (pr: { number: number }, { at, signal }: { at: unknown; signal: AbortSignal }) => {
      calls.push(['showPr', pr.number, at]);
      signals.push(signal);
    },
    showWorking: (ended: boolean) => void calls.push(['showWorking', ended]),
    showSidebarView: (on: string, landOn: unknown) =>
      void calls.push(['showSidebarView', on, landOn]),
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
      ['showSidebarView', 'enter', 'files'],
      ['showPr', 4, null],
      ['showWorking', true],
      ['showSidebarView', 'exit', null],
      ['showSidebarView', 'enter', null],
      ['showPr', 4, null],
    ]);
  });

  it('enter then exit before the mode is saved ends off, the saves sent in order', async () => {
    const { useReviewModes, modeOf } = await fresh();
    useReviewModes.getState().setMode('t1', gh(4));
    useReviewModes.getState().setMode('t1', null);
    expect(modeOf('t1')).toBeNull();
    expect(api['prReview:setMode']).toHaveBeenNthCalledWith(1, { taskId: 't1', pr: gh(4) });
    expect(api['prReview:setMode']).toHaveBeenNthCalledWith(2, { taskId: 't1', pr: null });
    expect(api['prReview:setMode']).toHaveBeenCalledTimes(2);
  });

  it('entering another PR shows it, and the view asked for if one was', async () => {
    const { useReviewModes } = await fresh();
    const { setMode, attach } = useReviewModes.getState();
    setMode('t1', gh(4));
    const surface = fakeSurface();
    attach('t1', surface);
    surface.calls.length = 0;
    setMode('t1', gh(5), 'threads');
    setMode('t1', gh(6));
    expect(surface.calls).toEqual([
      ['showSidebarView', 'enter', 'threads'],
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
    expect(surface.calls).toEqual([['showSidebarView', 'enter', 'history']]);
    expect(api['prReview:setMode']).toHaveBeenCalledTimes(1);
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
      ['showSidebarView', 'enter', null],
      ['showPr', 4, null],
      ['showPr', 5, null],
      ['showWorking', true],
      ['showSidebarView', 'exit', null],
    ]);
    expect(api['prReview:setMode']).not.toHaveBeenCalled();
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

  it('a PR view asked for is called off once the mode ends, moves to another PR, or the surface detaches', async () => {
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

  it("the person asking for the PR's view shows it over any view, in review mode only", async () => {
    const { useReviewModes } = await fresh();
    const { setMode, showPr, attach } = useReviewModes.getState();
    const asked: boolean[] = [];
    attach('t1', { ...fakeSurface(), showPr: (_pr, o) => void asked.push(o.overCommit) });
    showPr('t1');
    setMode('t1', gh(4));
    showPr('t1');
    expect(asked).toEqual([false, true]);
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
