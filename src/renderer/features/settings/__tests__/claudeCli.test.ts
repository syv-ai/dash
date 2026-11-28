import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClaudeCliInfo } from '@shared/types';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { claudeCli, recheckClaudeCli } from '@renderer/state/runtime';
import { useUi } from '@renderer/state/ui';
import { readCliWhenSettingsOpen } from '../resources';

vi.mock('@renderer/platform/toast', () => ({
  toast: { info: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}));
vi.mock('@renderer/platform/sounds', () => ({ playPeonSound: vi.fn() }));

const OLD = { installed: true, version: '2.0.0', supported: false } as ClaudeCliInfo;
const NEW = { installed: true, version: '2.1.332', supported: true } as ClaudeCliInfo;

let api: ReturnType<typeof makeElectronApiMock> & Record<string, ReturnType<typeof vi.fn>>;
const stops: Array<() => void> = [];

beforeEach(() => {
  claudeCli.clear();
  useUi.setState({ showSettings: false });
  // Main's probe: cached until a refresh runs `claude --version` again.
  let probe = OLD;
  api = makeElectronApiMock({
    detectClaude: vi.fn((opts?: { refresh?: boolean }) => {
      if (opts?.refresh) probe = NEW;
      return Promise.resolve({ success: true, data: probe });
    }),
  }) as typeof api;
  vi.stubGlobal('window', { electronAPI: api });
  stops.push(readCliWhenSettingsOpen());
});
afterEach(() => stops.splice(0).forEach((stop) => stop()));

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('claudeCli', () => {
  it("the gate's check again and Settings show the same CLI", async () => {
    // The shell holds the boot probe.
    stops.push(claudeCli.subscribe('cli', () => {}));
    await settled();
    await recheckClaudeCli();
    useUi.getState().setShowSettings(true);
    await settled();
    expect(claudeCli.get('cli').data).toEqual(NEW);
  });

  it('opening Settings reads the probe again', async () => {
    await claudeCli.ensure('cli');
    useUi.getState().setShowSettings(true);
    expect(api.detectClaude).toHaveBeenCalledTimes(2);
  });
});
