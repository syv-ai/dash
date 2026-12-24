import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GithubLinkUnsureError, GithubNoLinkError, GithubNoPushError } from '@main/services/forge';

const fake = vi.hoisted(() => ({
  toasts: [] as { kind: string; title: string; description?: string }[],
  git: [] as string[][],
  link: (_num: number): string => '',
  /** Whether gh has a login on a host (null: its default one). */
  cli: (_host: string | null): string => 'signed-in',
  origin: 'https://github.com/o/r.git',
}));

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }));
vi.mock('@main/utils/toast', () => ({
  toastRenderer: (toast: (typeof fake.toasts)[number]) => fake.toasts.push(toast),
}));
vi.mock('@main/services/forge', async (actual) => ({
  ...(await actual<typeof import('@main/services/forge')>()),
  linkGithubBranch: async (_cwd: string, num: number) => fake.link(num),
  getGithubCliStatus: async (host: string | null = null) => fake.cli(host),
}));
vi.mock('@main/services/git', async (actual) => ({
  ...(await actual<typeof import('@main/services/git')>()),
  getOriginUrl: async () => fake.origin,
  runGit: async (_cwd: string, args: string[]) => {
    fake.git.push(args);
    // No link made the branch on origin, so it can't be tracked yet.
    if (args[1] === '--set-upstream-to') throw new Error('no such upstream');
    return '';
  },
}));

import { worktreeService } from '../WorktreeService';

/** gh exiting 1 with `line` first on its stderr. */
const ghSays = (line: string) =>
  Object.assign(new Error(`${line}\nquery(...)`), { code: 1, stderr: `${line}\nmore` });

/** Publishes `feat/x` for `issues`, and waits until its branch is pushed. */
async function publish(issues: number[]): Promise<void> {
  worktreeService.publishBranch('/wt', 'feat/x', issues);
  await vi.waitFor(() => expect(fake.git.some(([cmd]) => cmd === 'push')).toBe(true));
}

beforeEach(() => {
  fake.toasts = [];
  fake.git = [];
  fake.cli = () => 'signed-in';
  fake.origin = 'https://github.com/o/r.git';
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => vi.restoreAllMocks());

describe('publishing a new branch whose issue link fails', () => {
  it("says gh's own reason, and pushes the branch", async () => {
    fake.link = () => {
      throw ghSays('error connecting to api.github.com');
    };
    await publish([7]);
    expect(fake.toasts).toEqual([
      expect.objectContaining({
        kind: 'error',
        title: "Issue #7 not linked to branch 'feat/x'",
        description: 'error connecting to api.github.com',
      }),
    ]);
  });

  it('tells issues that failed for one reason once, and another reason apart', async () => {
    fake.link = (num) => {
      throw ghSays(num === 9 ? 'no issue 9' : 'error connecting to api.github.com');
    };
    await publish([7, 9, 8]);
    expect(fake.toasts.map((t) => [t.title, t.description])).toEqual([
      ["Issues #7, #8 not linked to branch 'feat/x'", 'error connecting to api.github.com'],
      ["Issue #9 not linked to branch 'feat/x'", 'no issue 9'],
    ]);
  });

  it('names a missing login rather than what gh printed', async () => {
    fake.cli = () => 'signed-out';
    fake.link = () => {
      throw ghSays('To get started with GitHub CLI, please run:  gh auth login');
    };
    await publish([7]);
    expect(fake.toasts[0]?.description).toBe("The GitHub CLI isn't signed in (gh auth login)");
  });

  it("asks for a login on the checkout's own host", async () => {
    fake.origin = 'https://ghe.corp.example/o/r.git';
    fake.cli = (host) => (host === 'ghe.corp.example' ? 'signed-in' : 'signed-out');
    fake.link = () => {
      throw ghSays('error connecting to ghe.corp.example');
    };
    await publish([7]);
    expect(fake.toasts[0]?.description).toBe('error connecting to ghe.corp.example');
  });

  it('says once that a link may have been made, though GitHub then links no other issue', async () => {
    fake.link = (num) => {
      throw num === 7 ? new GithubLinkUnsureError() : new GithubNoLinkError();
    };
    await publish([7, 8]);
    expect(fake.toasts.map((t) => [t.title, t.description])).toEqual([
      ["Issue #7 may not be linked to branch 'feat/x'", new GithubLinkUnsureError().message],
    ]);
    expect(console.warn).toHaveBeenCalledTimes(2);
  });

  it('only logs it for a person who cannot push to the repository', async () => {
    fake.link = () => {
      throw new GithubNoPushError();
    };
    await publish([7]);
    expect(fake.toasts).toEqual([]);
    expect(console.warn).toHaveBeenCalledOnce();
  });

  it('only logs a second issue, which GitHub cannot link to the same branch', async () => {
    fake.link = (num) => {
      if (num === 7) return 'https://github.com/o/r/issues/7';
      throw new GithubNoLinkError();
    };
    await publish([7, 8]);
    expect(fake.toasts.map((t) => t.kind)).toEqual(['success']);
    expect(console.warn).toHaveBeenCalledOnce();
  });
});
