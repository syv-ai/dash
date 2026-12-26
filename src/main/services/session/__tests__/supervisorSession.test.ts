import { describe, it, expect } from 'vitest';
import type { SupervisorSession } from '@shared/supervisor';
import {
  buildDispatchArgs,
  ExtraArgsError,
  buildSessionSettings,
  parseAgentsJson,
  activityFromSupervisor,
  jobLaunchFrom,
  remoteControlUrlFrom,
  sameSessions,
  SESSION_REMOVED_DETAIL,
  SESSION_SLEEPING_DETAIL,
} from '../supervisorSession';

describe('buildSessionSettings', () => {
  it("merges the task's hooks with dashctl's and the context hook under SessionStart", () => {
    const cmd = (command: string) => ({ type: 'command' as const, command });
    const settings = buildSessionSettings({
      taskHooks: {
        hooks: {
          Stop: [{ matcher: '', hooks: [cmd('stop')] }],
          SessionStart: [{ matcher: 'clear', hooks: [cmd('idle')] }],
        },
        statusLine: cmd('status'),
      },
      sessionStart: [cmd('dashctl')],
      onReset: [cmd('context')],
      attribution: { commit: 'by Dash' },
      preGrantProjectMcp: true,
    });
    expect(settings).toEqual({
      hooks: {
        Stop: [{ matcher: '', hooks: [cmd('stop')] }],
        SessionStart: [
          { matcher: 'clear', hooks: [cmd('idle')] },
          { matcher: '', hooks: [cmd('dashctl')] },
          { matcher: 'clear', hooks: [cmd('context')] },
          { matcher: 'compact', hooks: [cmd('context')] },
        ],
      },
      statusLine: cmd('status'),
      attribution: { commit: 'by Dash' },
      enableAllProjectMcpServers: true,
    });
    expect(buildSessionSettings({ preGrantProjectMcp: false })).toEqual({});
  });

  it("empties the environment's compact window under one of its own, with no other env too", () => {
    expect(buildSessionSettings({ autoCompactWindow: 200_000 })).toEqual({
      autoCompactWindow: 200_000,
      env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '' },
    });
  });

  it('holds the allow list, the env and SessionStart in one object', () => {
    expect(
      buildSessionSettings({
        allowTools: ['Bash(dashctl tasks list:*)', 'Bash(dashctl tasks get:*)'],
        env: { WEB_PORT: '3001' },
        sessionStart: [{ type: 'command', command: 'echo hi' }],
      }),
    ).toEqual({
      permissions: { allow: ['Bash(dashctl tasks list:*)', 'Bash(dashctl tasks get:*)'] },
      env: { WEB_PORT: '3001' },
      hooks: {
        SessionStart: [{ matcher: '', hooks: [{ type: 'command', command: 'echo hi' }] }],
      },
    });
  });

  it('writes denyInsteadOfPrompting under permissions, only when on', () => {
    expect(buildSessionSettings({ denyInsteadOfPrompting: true })).toEqual({
      permissions: { denyInsteadOfPrompting: true },
    });
    expect(buildSessionSettings({ denyInsteadOfPrompting: false })).toEqual({});
  });

  it('runs the reset commands on clear and compact only', () => {
    const hook = { type: 'command' as const, command: 'echo ctx' };
    expect(buildSessionSettings({ onReset: [hook] })).toEqual({
      hooks: {
        SessionStart: [
          { matcher: 'clear', hooks: [hook] },
          { matcher: 'compact', hooks: [hook] },
        ],
      },
    });
  });

  it('leaves out what is empty', () => {
    expect(
      buildSessionSettings({ allowTools: [], env: {}, sessionStart: [], onReset: [] }),
    ).toEqual({});
  });
});

describe('buildDispatchArgs', () => {
  it('always backgrounds with --name, even on resume', () => {
    expect(buildDispatchArgs({ name: 'my task', resumeSessionId: 'abc-123' })).toEqual([
      '--bg',
      '--name',
      'my task',
      '--permission-mode',
      'default',
      '--resume',
      'abc-123',
    ]);
  });

  it('copies a conversation into a new session only beside --resume', () => {
    const copy = buildDispatchArgs({ name: 't', resumeSessionId: 'abc', forkSession: true });
    expect(copy.slice(-3)).toEqual(['--resume', 'abc', '--fork-session']);
    expect(buildDispatchArgs({ name: 't', forkSession: true })).not.toContain('--fork-session');
  });

  it('maps permission modes and model, and keeps the prompt last', () => {
    expect(
      buildDispatchArgs({
        name: 't',
        permissionMode: 'acceptEdits',
        model: 'opus',
        settingsPath: '/u/task-settings/t.json',
        prompt: 'do the thing',
      }),
    ).toEqual([
      '--bg',
      '--name',
      't',
      '--permission-mode',
      'acceptEdits',
      '--model',
      'opus',
      '--settings',
      '/u/task-settings/t.json',
      '--',
      'do the thing',
    ]);
    expect(buildDispatchArgs({ name: 't', permissionMode: 'bypassPermissions' })).toContain(
      '--dangerously-skip-permissions',
    );
    expect(buildDispatchArgs({ name: 't', model: 'default' })).not.toContain('--model');
  });

  it("passes Dash's Default explicitly, so the user's own defaultMode (maybe bypass) never applies", () => {
    for (const permissionMode of ['default', undefined] as const) {
      const args = buildDispatchArgs({ name: 't', permissionMode });
      expect(args[args.indexOf('--permission-mode') + 1]).toBe('default');
    }
    const auto = buildDispatchArgs({ name: 't', permissionMode: 'auto' });
    expect(auto[auto.indexOf('--permission-mode') + 1]).toBe('auto');
    const bypass = buildDispatchArgs({ name: 't', permissionMode: 'bypassPermissions' });
    expect(bypass).not.toContain('--permission-mode');
  });

  it("puts the person's extra arguments after Dash's flags and before the prompt", () => {
    expect(
      buildDispatchArgs({
        name: 't',
        model: 'opus',
        settingsPath: '/s.json',
        resumeSessionId: 's',
        extraArgs: `--chrome --add-dir /a '/b c'`,
        prompt: 'go',
      }),
    ).toEqual([
      '--bg',
      '--name',
      't',
      '--permission-mode',
      'default',
      '--model',
      'opus',
      '--settings',
      '/s.json',
      '--resume',
      's',
      '--chrome',
      '--add-dir',
      '/a',
      '/b c',
      '--',
      'go',
    ]);
    expect(buildDispatchArgs({ name: 't', extraArgs: '  ' })).toEqual(
      buildDispatchArgs({ name: 't' }),
    );
  });

  it('passes the effort, ultracode included, and none for no effort', () => {
    const args = buildDispatchArgs({ name: 't', model: 'opus', effort: 'ultracode' });
    expect(args.slice(5)).toEqual(['--model', 'opus', '--effort', 'ultracode']);
    expect(buildDispatchArgs({ name: 't', effort: null })).not.toContain('--effort');
  });

  it('passes the agent the session runs as', () => {
    expect(buildDispatchArgs({ name: 't', agent: 'p:review:security' }).slice(5)).toEqual([
      '--agent',
      'p:review:security',
    ]);
    expect(buildDispatchArgs({ name: 't', agent: null })).not.toContain('--agent');
  });

  it("passes the project's appended system prompt as one value", () => {
    const args = buildDispatchArgs({ name: 't', appendSystemPrompt: 'Use pnpm.\n- Never npm.' });
    expect(args.slice(5)).toEqual(['--append-system-prompt', 'Use pnpm.\n- Never npm.']);
    expect(buildDispatchArgs({ name: 't', appendSystemPrompt: '' })).not.toContain(
      '--append-system-prompt',
    );
  });

  it('passes the task folders as one --add-dir, ended by the next flag', () => {
    const args = buildDispatchArgs({
      name: 't',
      model: 'opus',
      addDirs: ['/a', '/b c'],
      settingsPath: '/s.json',
      prompt: 'go',
    });
    expect(args.slice(5)).toEqual([
      '--model',
      'opus',
      '--add-dir',
      '/a',
      '/b c',
      '--settings',
      '/s.json',
      '--',
      'go',
    ]);
    expect(buildDispatchArgs({ name: 't', addDirs: [] })).not.toContain('--add-dir');
  });

  it('refuses extra arguments that name a flag Dash owns, so Dash always wins', () => {
    expect(() => buildDispatchArgs({ name: 't', extraArgs: '--settings /mine.json' })).toThrow(
      ExtraArgsError,
    );
    expect(() => buildDispatchArgs({ name: 't', extraArgs: '-n other' })).toThrow(
      /-n is set by Dash/,
    );
    expect(() => buildDispatchArgs({ name: 't', extraArgs: 'hello' })).toThrow(/Start with a flag/);
  });

  it('ends the options with -- so a prompt starting with "-" stays the prompt', () => {
    const args = buildDispatchArgs({ name: 't', resumeSessionId: 's', prompt: '- fix the bug' });
    expect(args.slice(-2)).toEqual(['--', '- fix the bug']);
    expect(buildDispatchArgs({ name: 't' })).not.toContain('--');
  });
});

describe('jobLaunchFrom', () => {
  it("reads the settings file and permission mode a job's respawn passes, as 2.1.353 records them", () => {
    const flags = [
      '--name',
      'main',
      '--settings',
      '/u/task-settings/t1.json',
      '--permission-mode',
      'auto',
    ];
    expect(jobLaunchFrom({ respawnFlags: flags })).toEqual({
      settingsFile: '/u/task-settings/t1.json',
      permissionMode: 'auto',
    });
    expect(
      jobLaunchFrom({ respawnFlags: ['--settings=/u/t.json', '--permission-mode=plan'] }),
    ).toEqual({ settingsFile: '/u/t.json', permissionMode: 'plan' });
    expect(jobLaunchFrom({ respawnFlags: ['--dangerously-skip-permissions'] })).toEqual({
      settingsFile: null,
      permissionMode: 'bypassPermissions',
    });
  });

  it("reads no other flag's value as a flag, nor anything after --", () => {
    const flags = [
      '--append-system-prompt',
      '--settings',
      '--add-dir',
      '/a',
      '/b',
      '--',
      '--settings',
    ];
    expect(jobLaunchFrom({ respawnFlags: flags })).toEqual({
      settingsFile: null,
      permissionMode: null,
    });
    expect(
      jobLaunchFrom({
        respawnFlags: ['--name', '--dangerously-skip-permissions', '--settings', '/u/t.json'],
      }),
    ).toEqual({ settingsFile: '/u/t.json', permissionMode: null });
  });

  it('names neither for a job dispatched without them, and is unknown when the state says nothing', () => {
    expect(jobLaunchFrom({ respawnFlags: ['--name', 'main'] })).toEqual({
      settingsFile: null,
      permissionMode: null,
    });
    expect(jobLaunchFrom({ state: 'working' })).toBeUndefined();
    expect(jobLaunchFrom({ respawnFlags: 'oops' })).toBeUndefined();
    expect(jobLaunchFrom(null)).toBeUndefined();
  });
});

describe('parseAgentsJson', () => {
  it('parses background and interactive rows with missing optional fields', () => {
    const rows = parseAgentsJson(
      JSON.stringify([
        {
          id: '5ebbd6cc',
          sessionId: '5ebbd6cc-43bd-4b1e-9c2f-0000',
          name: 'task-a',
          cwd: '/repo/.claude/worktrees/task-a',
          kind: 'background',
          startedAt: 1,
          state: 'blocked',
          status: 'idle',
          pid: 42,
          extra: { ignored: true },
        },
        { cwd: '/repo', kind: 'interactive', startedAt: 2, status: 'busy', pid: 7 },
        { nope: true },
      ]),
    )!;
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ id: '5ebbd6cc', kind: 'background', state: 'blocked' });
    expect(rows[1]).toMatchObject({ kind: 'interactive', status: 'busy' });
    expect(rows[1]!.id).toBeUndefined();
  });

  it('degrades unknown enum values to undefined, and says when the output is no listing', () => {
    const rows = parseAgentsJson(
      JSON.stringify([{ cwd: '/x', state: 'hibernating', status: 'zzz', startedAt: 0 }]),
    )!;
    expect(rows[0]!.state).toBeUndefined();
    expect(rows[0]!.status).toBeUndefined();
    expect(parseAgentsJson('not json')).toBeNull();
    expect(parseAgentsJson('{}')).toBeNull();
    expect(parseAgentsJson('[{"nope":true},7]')).toBeNull();
    expect(parseAgentsJson('[]')).toEqual([]);
  });
});

describe('sameSessions', () => {
  const row = (over: Partial<SupervisorSession> = {}): SupervisorSession => ({
    home: 'default',
    id: 'a1',
    sessionId: 'a1-uuid',
    cwd: '/wt',
    kind: 'background',
    startedAt: 1,
    state: 'working',
    pid: 42,
    ...over,
  });

  it('holds for equal rows in separate objects', () => {
    expect(sameSessions([row(), row({ id: 'b2' })], [row(), row({ id: 'b2' })])).toBe(true);
  });

  it.each<[string, Partial<SupervisorSession>]>([
    ['state', { state: 'done' }],
    ['detail', { detail: 'reading files' }],
    ['waitingFor', { waitingFor: 'permission' }],
    ['home', { home: '/srv/second' }],
    ['pid', { pid: 43 }],
    ['pid gone', { pid: undefined }],
  ])('breaks on a changed %s', (_field, over) => {
    expect(sameSessions([row()], [row(over)])).toBe(false);
  });

  it('breaks on a row added, removed or moved', () => {
    expect(sameSessions([row()], [row(), row({ id: 'b2' })])).toBe(false);
    expect(sameSessions([row(), row({ id: 'b2' })], [row()])).toBe(false);
    expect(sameSessions([row(), row({ id: 'b2' })], [row({ id: 'b2' }), row()])).toBe(false);
  });
});

describe('activityFromSupervisor', () => {
  const base = {
    home: 'default',
    cwd: '/x',
    kind: 'background' as const,
    startedAt: 0,
    id: 'a',
    pid: 1,
  };

  it('maps status and state onto Dash activity', () => {
    expect(activityFromSupervisor({ ...base, status: 'busy' }).state).toBe('busy');
    expect(
      activityFromSupervisor({ ...base, status: 'waiting', waitingFor: 'input needed' }),
    ).toEqual({
      state: 'waiting',
      detail: 'input needed',
    });
    expect(activityFromSupervisor({ ...base, status: 'idle', state: 'done' }).state).toBe('idle');
    expect(activityFromSupervisor({ ...base, state: 'failed', detail: 'boom' })).toEqual({
      state: 'error',
      error: { type: 'supervisor', message: 'boom' },
    });
  });

  it('treats stopped, pid-less and missing jobs as stopped with a reason', () => {
    expect(activityFromSupervisor({ ...base, state: 'stopped' })).toEqual({
      state: 'stopped',
      detail: SESSION_SLEEPING_DETAIL,
    });
    expect(activityFromSupervisor({ ...base, pid: undefined, state: 'done' }).state).toBe(
      'stopped',
    );
    expect(activityFromSupervisor(undefined)).toEqual({
      state: 'stopped',
      detail: SESSION_REMOVED_DETAIL,
    });
  });
});

describe('remoteControlUrlFrom', () => {
  it("links a bridge to its claude.ai session, which names the bridge's id (2.1.353)", () => {
    expect(remoteControlUrlFrom({ bridgeSessionId: 'cse_01Fg7zvdNgCrkbQxVGoxqVyk' })).toBe(
      'https://claude.ai/code/session_01Fg7zvdNgCrkbQxVGoxqVyk',
    );
  });

  it('is null with no bridge, and undefined when the state cannot say', () => {
    expect(remoteControlUrlFrom({ state: 'working' })).toBeNull();
    expect(remoteControlUrlFrom({ bridgeSessionId: 'session_01Fg' })).toBeUndefined();
    expect(remoteControlUrlFrom(undefined)).toBeUndefined();
  });
});
