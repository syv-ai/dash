// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bus, confirmQueue } from '@renderer/platform';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { useSettings } from '@renderer/state/settings';
import {
  askToRunScripts,
  forgetScripts,
  offerScripts,
  useScriptState,
  followStoppedPages,
  type FileVersion,
} from '../htmlScripts';

const track = vi.hoisted(() => vi.fn());
vi.mock('@renderer/platform', async (original) => ({
  ...(await original<typeof import('@renderer/platform')>()),
  track,
}));

describe('whether a file may run its scripts', () => {
  const FILE: FileVersion = { file: '/wt/report.html', revision: null };
  const OTHER: FileVersion = { file: '/wt/other.html', revision: null };
  const IN_PR: FileVersion = { ...FILE, revision: 'abc1234def' };
  const PAGE = '<script>go()</script>';

  afterEach(() => {
    confirmQueue.pending()?.close();
    forgetScripts();
    useSettings.getState().setRunHtmlScripts(false);
    track.mockClear();
  });

  const read = (version: FileVersion) => renderHook(() => useScriptState(version)).result.current;
  const mayRun = (version: FileVersion) => read(version).state === 'on';
  const answer = (given: { confirmed: boolean; checked: boolean }) =>
    act(async () => {
      const asked = confirmQueue.pending()!;
      asked.settle(given);
      asked.close();
    });

  it('is no until the person says so, for that file alone', async () => {
    expect(mayRun(FILE)).toBe(false);
    void askToRunScripts(FILE);
    expect(confirmQueue.pending()).toMatchObject({
      title: 'Run the scripts in report.html?',
      // The page is code: a reflexive Enter must not run it.
      focusCancel: true,
    });
    await answer({ confirmed: true, checked: false });
    expect(mayRun(FILE)).toBe(true);
    expect(mayRun(OTHER)).toBe(false);
    expect(useSettings.getState().runHtmlScripts).toBe(false);
  });

  it('is yes for every file once they are always to run, and no again once that is off', async () => {
    void askToRunScripts(FILE);
    await answer({ confirmed: true, checked: true });
    expect([mayRun(FILE), mayRun(OTHER)]).toEqual([true, true]);
    act(() => useSettings.getState().setRunHtmlScripts(false));
    expect(mayRun(FILE)).toBe(false);
  });

  it('stays no after Not now, the box ticked or not', async () => {
    void askToRunScripts(FILE);
    await answer({ confirmed: false, checked: true });
    expect(mayRun(FILE)).toBe(false);
  });

  it('is offered once per file, and only where scripts would be off', async () => {
    offerScripts(FILE, '<p>plain</p>');
    expect(confirmQueue.pending()).toBeNull();
    offerScripts(FILE, PAGE);
    await answer({ confirmed: false, checked: false });
    offerScripts(FILE, PAGE);
    expect(confirmQueue.pending()).toBeNull();
    act(() => useSettings.getState().setRunHtmlScripts(true));
    offerScripts(OTHER, PAGE);
    expect(confirmQueue.pending()).toBeNull();
  });

  it('is for one version of it: a yes to the working file is none to a PR’s, nor the other way', async () => {
    void askToRunScripts(FILE);
    await answer({ confirmed: true, checked: false });
    expect([mayRun(FILE), mayRun(IN_PR)]).toEqual([true, false]);
    offerScripts(IN_PR, PAGE);
    expect(confirmQueue.pending()!.message).toContain('abc1234');
    await answer({ confirmed: true, checked: false });
    expect([mayRun(IN_PR), mayRun({ ...FILE, revision: 'fed4321' })]).toEqual([true, false]);
  });

  describe('once main has stopped its page', () => {
    let unfollow: () => void;
    beforeEach(() => {
      window.electronAPI = makeElectronApiMock() as unknown as typeof window.electronAPI;
      unfollow = followStoppedPages();
    });
    afterEach(() => unfollow());
    const stop = (version: FileVersion) => {
      const { key } = read(version);
      act(() => bus.emit('editor:pagesStopped', { versions: [key] }));
    };

    it('is no, and takes a new yes', async () => {
      void askToRunScripts(FILE);
      await answer({ confirmed: true, checked: false });
      stop(FILE);
      expect(read(FILE)).toMatchObject({ state: 'stopped', asks: true });
      offerScripts(FILE, PAGE);
      expect(confirmQueue.pending()).toBeNull();
      void askToRunScripts(FILE);
      await answer({ confirmed: false, checked: false });
      expect(read(FILE).state).toBe('stopped');
      void askToRunScripts(FILE);
      await answer({ confirmed: true, checked: false });
      expect(mayRun(FILE)).toBe(true);
    });

    it('has lost the yes it had, also once a press under the setting has run it', async () => {
      void askToRunScripts(FILE);
      await answer({ confirmed: true, checked: false });
      stop(FILE);
      act(() => useSettings.getState().setRunHtmlScripts(true));
      await act(() => askToRunScripts(FILE));
      act(() => useSettings.getState().setRunHtmlScripts(false));
      expect(read(FILE).state).toBe('off');
    });

    it('is no for that file alone where every file’s run, until the person presses', async () => {
      act(() => useSettings.getState().setRunHtmlScripts(true));
      stop(FILE);
      expect([read(FILE).state, read(OTHER).state]).toEqual(['stopped', 'on']);
      // Shown rendered again is no press.
      offerScripts(FILE, PAGE);
      expect(read(FILE)).toMatchObject({ state: 'stopped', asks: false });
      await act(() => askToRunScripts(FILE));
      expect(confirmQueue.pending()).toBeNull();
      expect(mayRun(FILE)).toBe(true);
      // The press was no yes of its own: the setting still takes it back.
      act(() => useSettings.getState().setRunHtmlScripts(false));
      expect(mayRun(FILE)).toBe(false);
    });
  });

  it('counts the answer, never the file', async () => {
    for (const [confirmed, checked] of [
      [true, false],
      [true, true],
      [false, false],
    ] as const) {
      useSettings.getState().setRunHtmlScripts(false);
      void askToRunScripts(FILE);
      await answer({ confirmed, checked });
    }
    expect(track.mock.calls).toEqual(
      ['file', 'always', 'not_now'].map((given) => ['html_scripts_answered', { answer: given }]),
    );
  });
});
