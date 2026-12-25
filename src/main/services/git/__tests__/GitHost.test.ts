import { describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'events';
import * as os from 'os';
import { isExpected, setFaultSink } from '@shared/caught';
import { GIT_HOST_LOST, GitHost, isGitHostLost, type GitHostChild } from '../GitHost';
import type { GitReply, GitRequest } from '../gitRun';

/** A stand-in utility process: it records what main posts and answers or exits on cue. */
class FakeChild extends EventEmitter implements GitHostChild {
  readonly posted: { id: number; request: GitRequest }[] = [];
  postMessage(message: { id: number; request: GitRequest }) {
    this.posted.push(message);
  }
  kill() {
    return true;
  }
  answer(reply: GitReply, index = 0) {
    this.emit('message', { id: this.posted[index]!.id, reply });
  }
  exit(code = 1) {
    this.emit('exit', code);
  }
}

function host() {
  const children: FakeChild[] = [];
  const fellBack = vi.fn();
  const quit = { begun: false };
  const gitHost = new GitHost(
    () => {
      const child = new FakeChild();
      children.push(child);
      return child;
    },
    () => true,
    fellBack,
    () => quit.begun,
  );
  return { gitHost, children, fellBack, quit };
}

const opts = { cwd: os.tmpdir(), timeout: 5000 };
const settle = () => new Promise((resolve) => setImmediate(resolve));

describe('GitHost', () => {
  it("answers a run with the host's reply", async () => {
    const { gitHost, children } = host();
    const run = gitHost.exec(['status'], opts);
    expect(children[0]!.posted[0]!.request).toMatchObject({ args: ['status'], cwd: opts.cwd });
    children[0]!.answer({ stdout: 'clean\n', stderr: '' });
    await expect(run).resolves.toEqual({ stdout: 'clean\n', stderr: '' });
  });

  it('passes a lane on to the host, and answers a run its lane superseded as SUPERSEDED', async () => {
    const { gitHost, children } = host();
    const run = gitHost.exec(['grep', 'x'], { ...opts, lane: 'search:files:/wt' });
    expect(children[0]!.posted[0]!.request.lane).toBe('search:files:/wt');
    children[0]!.answer({
      stdout: '',
      stderr: '',
      failure: { message: 'killed', killed: true, signal: 'SIGTERM', superseded: true },
    });
    await expect(run).rejects.toMatchObject({ name: 'IpcError', code: 'SUPERSEDED' });
  });

  it('fails a run pending on a host that exits as lost, not as git, and starts another', async () => {
    const { gitHost, children } = host();
    const run = gitHost.exec(['log'], opts);
    children[0]!.exit(9);
    const failure = await run.catch((e: unknown) => e);
    expect(failure).toMatchObject({ code: GIT_HOST_LOST, stderr: '' });
    expect(isGitHostLost(failure)).toBe(true);

    const next = gitHost.exec(['log'], opts);
    expect(children).toHaveLength(2);
    children[1]!.answer({ stdout: 'ok', stderr: '' });
    await expect(next).resolves.toMatchObject({ stdout: 'ok' });
  });

  it('reports a lost host once, whatever number of runs it takes with it, and none at a quit', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const sink = vi.fn();
    setFaultSink(sink);
    const { gitHost, children } = host();
    const runs = [gitHost.exec(['log'], opts), gitHost.exec(['status'], opts)];
    children[0]!.exit(9);
    for (const run of runs) expect(isExpected(await run.catch((e: unknown) => e))).toBe(true);
    expect(sink.mock.calls.map(([where]) => where)).toEqual(['gitHost.exit']);

    const cut = gitHost.exec(['log'], opts);
    gitHost.dispose();
    children[1]!.exit(0);
    await cut.catch(() => {});
    expect(sink).toHaveBeenCalledOnce();
    setFaultSink(null);
    error.mockRestore();
  });

  it('fails a run a quit cuts off as lost, and as no fault', async () => {
    const { gitHost, children } = host();
    const run = gitHost.exec(['fetch'], opts);
    gitHost.dispose();
    children[0]!.exit(0);
    const failure = await run.catch((e: unknown) => e);
    expect(isGitHostLost(failure)).toBe(true);
    expect(isExpected(failure)).toBe(true);
  });

  it('takes a host that exits between the start of a quit and dispose for cut off, not lost', async () => {
    const sink = vi.fn();
    setFaultSink(sink);
    const { gitHost, children, quit } = host();
    const run = gitHost.exec(['fetch'], opts);
    quit.begun = true;
    children[0]!.exit(15);
    const failure = await run.catch((e: unknown) => e);
    setFaultSink(null);
    expect(failure).toMatchObject({ code: 'ABORT_ERR' });
    expect(isExpected(failure)).toBe(true);
    expect(sink).not.toHaveBeenCalled();
  });

  it('counts no failed start for a host a quit ends', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { gitHost, children, fellBack, quit } = host();
    for (let i = 0; i < 2; i++) {
      quit.begun = i === 1;
      const run = gitHost.exec(['status'], opts);
      children[i]!.exit(15);
      await run.catch(() => {});
    }
    expect(fellBack).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it('runs git in-process for the rest of the run once two hosts in a row die unanswered', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const { gitHost, children, fellBack } = host();
    for (let i = 0; i < 2; i++) {
      const run = gitHost.exec(['status'], opts);
      children[i]!.exit();
      await run.catch(() => {});
    }
    // git itself answers: outside a repository, its own failure (128), not a lost run.
    const inProcess = await gitHost.exec(['rev-parse', '--git-dir'], opts).catch((e: unknown) => e);
    expect(children).toHaveLength(2);
    expect(isGitHostLost(inProcess)).toBe(false);
    expect(info).toHaveBeenCalledTimes(1);
    expect(fellBack).toHaveBeenCalledTimes(1);
    info.mockRestore();
  });

  it('keeps hosting after a host that had answered dies', async () => {
    const { gitHost, children, fellBack } = host();
    for (let i = 0; i < 3; i++) {
      const run = gitHost.exec(['status'], opts);
      children[i]!.answer({ stdout: '', stderr: '' });
      await run;
      children[i]!.exit();
      await settle();
    }
    gitHost.exec(['status'], opts).catch(() => {});
    expect(children).toHaveLength(4);
    expect(fellBack).not.toHaveBeenCalled();
  });
});
