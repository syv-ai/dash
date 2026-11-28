import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GitStatus } from '@shared/types';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';

/* The git module's wiring: what HEAD moving reads again. */

vi.mock('@renderer/features/terminal/engine/SessionRegistry', () => ({
  sessionRegistry: { dispose: vi.fn(), disposeByPrefix: vi.fn(), restartAllForTask: vi.fn() },
}));
vi.mock('@renderer/platform/toast', () => ({
  toast: { info: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}));
vi.mock('@renderer/platform/sounds', () => ({
  playPeonSound: vi.fn(),
  playNotificationSound: vi.fn(),
}));

const status = (over: Partial<GitStatus> = {}): GitStatus => ({
  branch: 'feature',
  headSha: 'a1',
  hasUpstream: true,
  upstream: { remote: 'origin', branch: 'feature' },
  ahead: 0,
  behind: 0,
  files: [],
  ...over,
});
const settle = () => new Promise((r) => setTimeout(r, 0));

let api: Record<'gitGetUpstreamCommits' | 'editorListCommits', ReturnType<typeof vi.fn>>;
const stops: Array<() => void> = [];

beforeEach(() => {
  vi.resetModules();
  api = makeElectronApiMock({
    gitGetUpstreamCommits: vi.fn(() =>
      Promise.resolve({ success: true, data: { unpushed: [], upstreamHead: null } }),
    ),
    editorListCommits: vi.fn(() => Promise.resolve({ success: true, data: [] })),
  }) as unknown as typeof api;
  vi.stubGlobal('window', { electronAPI: api });
});
afterEach(() => {
  stops.splice(0).forEach((stop) => stop());
  vi.unstubAllGlobals();
});

async function boot() {
  const platform = await import('@renderer/platform');
  const git = await import('../gitStore');
  const resources = await import('../resources');
  const { gitModule } = await import('../module');
  stops.push(platform.runInit(gitModule.init));
  stops.push(resources.upstreamCommits.subscribe('/wt/a', () => {}));
  stops.push(resources.lastCommit.subscribe('/wt/a', () => {}));
  git.useGit.setState({ gitStatus: status(), gitStatusCwd: '/wt/a' });
  await settle();
  api.gitGetUpstreamCommits.mockClear();
  api.editorListCommits.mockClear();
  return git.useGit;
}

describe('gitModule', () => {
  it('a HEAD move reads the unpushed commits and the last commit again', async () => {
    const useGit = await boot();
    useGit.setState({ gitStatus: status({ headSha: 'b2', ahead: 1 }), gitStatusCwd: '/wt/a' });
    expect(api.gitGetUpstreamCommits).toHaveBeenCalledWith('/wt/a');
    expect(api.editorListCommits).toHaveBeenCalledWith({ cwd: '/wt/a', limit: 1 });
  });

  it('a file edit reads neither again', async () => {
    const useGit = await boot();
    const edit = { path: 'a.ts', status: 'modified', staged: false, additions: 1, deletions: 0 };
    useGit.setState({
      gitStatus: status({ files: [edit as GitStatus['files'][number]] }),
      gitStatusCwd: '/wt/a',
    });
    expect(api.gitGetUpstreamCommits).not.toHaveBeenCalled();
    expect(api.editorListCommits).not.toHaveBeenCalled();
  });
});
