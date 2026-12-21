import { describe, expect, it, vi } from 'vitest';
import type { PrRef } from '@shared/pr';
import { linkCreatedPrs, type CreatedPrDeps } from '../prLinks';
import type { ToolCall } from '../createdPrs';
import type { TaskPrsRepo } from '../taskPrsRepo';

const ORIGIN = 'git@github.com:me/r.git';
const opened = (url: string): ToolCall => ({
  name: 'Bash',
  input: { command: 'git push -u origin feat && gh pr create --fill' },
  response: { stdout: `${url}\n`, stderr: '' },
});

/** The links a fake repo holds, and deps over it for task t1 in checkout /wt. */
function linking(upstream: string | null = null, remote = ORIGIN) {
  const links: PrRef[] = [];
  const repo: TaskPrsRepo = {
    list: () => links.map((l) => ({ ...l, snapshot: null })),
    add: (_t, pr) => {
      if (links.some((l) => l.number === pr.number)) return false;
      links.push(pr);
      return true;
    },
    update: () => {},
    remove: () => false,
  };
  const deps = {
    repo: () => repo,
    changed: vi.fn<(taskId: string) => void>(),
    checkout: vi.fn((id: string) => (id === 't1' ? { cwd: '/wt', remote } : null)),
    ghRepoUrl: vi.fn(async (_cwd: string) => upstream),
  } satisfies CreatedPrDeps;
  return { links, deps };
}

describe('linkCreatedPrs', () => {
  it("links a PR the task's session opened on its project's repository, and tells the renderer", async () => {
    const { links, deps } = linking();
    await linkCreatedPrs('t1', opened('https://github.com/me/r/pull/12'), deps);
    expect(deps.checkout).toHaveBeenCalledWith('t1');
    expect(links).toEqual([{ provider: 'github', number: 12 }]);
    expect(deps.changed).toHaveBeenCalledWith('t1');
  });

  it('tells the renderer nothing for a PR already linked', async () => {
    const { deps } = linking();
    await linkCreatedPrs('t1', opened('https://github.com/me/r/pull/12'), deps);
    await linkCreatedPrs('t1', opened('https://github.com/me/r/pull/12'), deps);
    expect(deps.changed).toHaveBeenCalledTimes(1);
  });

  it("links a fork checkout's PR on the upstream repository gh resolves for it", async () => {
    const { links, deps } = linking('https://github.com/up/r');
    await linkCreatedPrs('t1', opened('https://github.com/up/r/pull/30'), deps);
    expect(deps.ghRepoUrl).toHaveBeenCalledWith('/wt');
    expect(links).toEqual([{ provider: 'github', number: 30 }]);
  });

  it('links what gh printed on an SSH-alias checkout when gh then cannot name its repository', async () => {
    const { links, deps } = linking(null, 'git@github-work:me/r.git');
    await linkCreatedPrs('t1', opened('https://github.com/me/r/pull/12'), deps);
    expect(links).toEqual([{ provider: 'github', number: 12 }]);
  });

  it("links no other repository's PR, nor any for a task that's gone", async () => {
    const { links, deps } = linking('https://github.com/me/r');
    await linkCreatedPrs('t1', opened('https://github.com/else/r/pull/30'), deps);
    await linkCreatedPrs('gone', opened('https://github.com/me/r/pull/12'), deps);
    expect(links).toEqual([]);
    expect(deps.changed).not.toHaveBeenCalled();
  });

  it('looks nothing up for a call that opens no PR', async () => {
    const { deps } = linking();
    await linkCreatedPrs(
      't1',
      { name: 'Bash', input: { command: 'ls' }, response: 'https://github.com/me/r/pull/1' },
      deps,
    );
    expect(deps.checkout).not.toHaveBeenCalled();
  });
});
