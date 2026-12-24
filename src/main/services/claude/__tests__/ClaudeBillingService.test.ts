import { beforeEach, describe, expect, it, vi } from 'vitest';
import { pinPlatform } from '@shared/__tests__/helpers/platform';
import authStatus from '@main/claudeContract/__tests__/fixtures/auth-status-2.1.353.json';

type Answer = { stdout?: string; code?: number; hold?: Promise<void> };
const runs = vi.hoisted(() => [] as Array<{ file: string; args: string[]; cwd?: string }>);
const answers = vi.hoisted(() => [] as Answer[]);
vi.mock('@main/utils/cliExec', () => ({
  execCli: async (file: string, args: string[], opts: { cwd?: string }) => {
    runs.push({ file, args, cwd: opts.cwd });
    const answer = answers.shift() ?? { stdout: '' };
    await answer.hold;
    if (answer.code === undefined) return { stdout: answer.stdout ?? '', stderr: '' };
    throw Object.assign(new Error('exit'), { code: answer.code, stdout: answer.stdout ?? '' });
  },
}));
vi.mock('../claudeCli', () => ({ findClaudePath: async () => '/bin/claude' }));
const drift = vi.hoisted(() => ({ reportFindings: vi.fn() }));
vi.mock('@main/claudeContract/driftReporter', () => drift);
const sent = vi.hoisted(() => [] as unknown[]);
vi.mock('@main/utils/broadcast', () => ({
  broadcast: (_channel: string, payload: unknown) => sent.push(payload),
}));

import { claudeBillingService } from '../ClaudeBillingService';

const said = (method: keyof typeof authStatus.outputs, code?: number): Answer => ({
  stdout: JSON.stringify(authStatus.outputs[method]),
  code,
});
/** Let the background read settle. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  claudeBillingService.forget('t1');
  claudeBillingService.forget('t2');
  runs.length = 0;
  answers.length = 0;
  sent.length = 0;
  drift.reportFindings.mockClear();
});

describe('claudeBillingService', () => {
  pinPlatform('linux');

  it("reads `claude auth status` in the task's folder and sends each task's billing", async () => {
    answers.push(said('api_key'), said('claude.ai'));
    claudeBillingService.refresh('t1', '/w/one', { ANTHROPIC_API_KEY: 'k' });
    claudeBillingService.refresh('t2', '/w/two', {});
    await settled();
    expect(runs).toEqual([
      { file: '/bin/claude', args: ['auth', 'status'], cwd: '/w/one' },
      { file: '/bin/claude', args: ['auth', 'status'], cwd: '/w/two' },
    ]);
    expect(claudeBillingService.getAll()).toEqual({ t1: 'api', t2: 'subscription' });
    expect(sent.at(-1)).toEqual({ t1: 'api', t2: 'subscription' });
  });

  it('decides an OAuth token by the env the session runs with', async () => {
    answers.push({
      stdout: JSON.stringify({
        ...authStatus.outputs.none,
        loggedIn: true,
        authMethod: 'oauth_token',
      }),
    });
    claudeBillingService.refresh('t1', '/w', { ANTHROPIC_AUTH_TOKEN: 't' });
    await settled();
    expect(claudeBillingService.getAll()).toEqual({ t1: 'api' });
  });

  it('reads again only when the folder or the env changed', async () => {
    answers.push(said('claude.ai'), said('api_key'));
    claudeBillingService.refresh('t1', '/w', {});
    await settled();
    claudeBillingService.refresh('t1', '/w', {});
    await settled();
    expect(runs).toHaveLength(1);
    claudeBillingService.refresh('t1', '/w', { ANTHROPIC_API_KEY: 'k' });
    await settled();
    expect(runs).toHaveLength(2);
    expect(claudeBillingService.getAll()).toEqual({ t1: 'api' });
  });

  it('signed out (exit 1) is no billing, and no drift', async () => {
    answers.push(said('none', 1));
    claudeBillingService.refresh('t1', '/w', {});
    await settled();
    expect(claudeBillingService.getAll()).toEqual({});
    expect(drift.reportFindings).toHaveBeenCalledWith('auth-status', [], expect.any(String));
  });

  it('another exit is drift, no billing, and read again at the next start', async () => {
    answers.push({ code: 2 }, said('api_key'));
    claudeBillingService.refresh('t1', '/w', {});
    await settled();
    expect(drift.reportFindings).toHaveBeenCalledWith(
      'auth-status',
      [{ kind: 'unexpected-exit-code', path: 'exit', value: '2' }],
      expect.any(String),
    );
    expect(claudeBillingService.getAll()).toEqual({});
    claudeBillingService.refresh('t1', '/w', {});
    await settled();
    expect(claudeBillingService.getAll()).toEqual({ t1: 'api' });
  });

  it('a read that lands after the task was forgotten is dropped', async () => {
    let release!: () => void;
    answers.push({ ...said('api_key'), hold: new Promise((r) => (release = r)) });
    claudeBillingService.refresh('t1', '/w', {});
    claudeBillingService.forget('t1');
    release();
    await settled();
    expect(claudeBillingService.getAll()).toEqual({});
  });

  it('a forgotten task is sent without its entry', async () => {
    answers.push(said('api_key'));
    claudeBillingService.refresh('t1', '/w', {});
    await settled();
    claudeBillingService.forget('t1');
    expect(sent.at(-1)).toEqual({});
  });
});
