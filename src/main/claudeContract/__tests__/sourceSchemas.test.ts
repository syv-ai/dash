import { describe, expect, it } from 'vitest';
import { checkShape } from '../check';
import { statusLineSchema } from '../statusLineSchema';
import {
  checkAgentsJson,
  checkDispatchOutput,
  checkVersionOutput,
  exitCodeDrift,
  readAuthStatus,
  readSignIn,
} from '../cliSchemas';
import {
  checkClaudeState,
  checkInstalledPlugins,
  checkJobState,
  checkSessionEntry,
  checkTranscriptEntryType,
  checkTranscriptUsage,
} from '../internalSchemas';
import statusLineDocs from './fixtures/statusline-docs.json';
import agents from './fixtures/agents-2.1.332.json';
import authStatus from './fixtures/auth-status-2.1.353.json';

describe('statusLine', () => {
  it('matches the documented full payload', () => {
    expect(checkShape(statusLineSchema, statusLineDocs)).toEqual([]);
  });

  it('knows scratchpad_dir, which 2.1.332 sends though the docs leave it out', () => {
    expect(checkShape(statusLineSchema, { ...statusLineDocs, scratchpad_dir: '/s' })).toEqual([]);
  });

  it('allows the documented nulls early in a session', () => {
    const early = {
      ...statusLineDocs,
      context_window: {
        ...statusLineDocs.context_window,
        used_percentage: null,
        remaining_percentage: null,
        current_usage: null,
      },
    };
    expect(checkShape(statusLineSchema, early)).toEqual([]);
  });

  it('reports a new rate-limit window and a model given as a string', () => {
    const drifted = {
      ...statusLineDocs,
      model: 'opus',
      rate_limits: {
        ...statusLineDocs.rate_limits,
        one_hour: { used_percentage: 1, resets_at: 1 },
      },
    };
    expect(checkShape(statusLineSchema, drifted)).toEqual([
      { kind: 'wrong-type', path: 'model' },
      { kind: 'unexpected-field', path: 'rate_limits.one_hour' },
    ]);
  });
});

describe('claude agents --json', () => {
  it('matches the 2.1.332 listing', () => {
    expect(checkAgentsJson(JSON.stringify(agents.rows))).toEqual([]);
  });

  it('reports an unknown state, a new field and output that is not JSON', () => {
    const row = { ...agents.rows[0], state: 'paused', effort: 'high' };
    expect(checkAgentsJson(JSON.stringify([row]))).toEqual([
      { kind: 'unknown-enum-value', path: '[].state', value: 'paused' },
      { kind: 'unexpected-field', path: '[].effort' },
    ]);
    expect(checkAgentsJson('Error: no supervisor')).toEqual([
      { kind: 'unparseable-output', path: 'stdout' },
    ]);
  });
});

describe('claude auth status', () => {
  it('matches each 2.1.353 output and reads its sign-in method, nothing more', () => {
    for (const [method, output] of Object.entries(authStatus.outputs)) {
      expect(readAuthStatus(JSON.stringify(output)), method).toEqual({
        authMethod: method,
        findings: [],
      });
    }
  });

  it('reports an unknown method, which reads as none known, and a new field', () => {
    const output = { ...authStatus.outputs.api_key, authMethod: 'sso', region: 'eu' };
    expect(readAuthStatus(JSON.stringify(output))).toEqual({
      authMethod: null,
      findings: [
        { kind: 'unknown-enum-value', path: 'authMethod', value: 'sso' },
        { kind: 'unexpected-field', path: 'region' },
      ],
    });
  });

  it('reads who is signed in for Settings, and nothing of one who is not', () => {
    const signedIn = { ...authStatus.outputs['claude.ai'], loggedIn: true, email: 'a@example.com' };
    expect(readSignIn(JSON.stringify(signedIn))).toEqual({
      signIn: { signedIn: true, email: 'a@example.com' },
      findings: [],
    });
    expect(readSignIn(JSON.stringify({ ...signedIn, loggedIn: false })).signIn).toEqual({
      signedIn: false,
      email: null,
    });
    expect(readSignIn('Not logged in')).toMatchObject({ signIn: null, findings: [{}] });
  });

  it('reports output that is not JSON', () => {
    expect(readAuthStatus('Not logged in')).toEqual({
      authMethod: null,
      findings: [{ kind: 'unparseable-output', path: 'stdout' }],
    });
  });
});

describe('CLI output and exit codes', () => {
  it('reads `claude --version`', () => {
    expect(checkVersionOutput('2.1.332 (Claude Code)\n')).toEqual([]);
    expect(checkVersionOutput('Claude Code v3')).toEqual([
      { kind: 'unparseable-output', path: 'stdout' },
    ]);
  });

  it("knows `claude --bg`'s job line and the refusals Dash acts on (2.1.332, live)", () => {
    for (const output of [
      'backgrounded · 2a684244 · agentflags-extra\n',
      "Couldn't start a background session: the supervisor is not running",
      'Workspace not trusted. Run `claude` in /p/proj once and accept the trust prompt, then retry.',
      'Added folder not trusted: /p/untrusted-dir. Leave out its --add-dir or, if you trust it and everything in its repository or below it, start `claude` there once and accept the trust prompt.',
    ]) {
      expect(checkDispatchOutput(output), output).toEqual([]);
    }
    expect(checkDispatchOutput('Error: something new')).toEqual([
      { kind: 'unparseable-output', path: 'stdout' },
    ]);
  });

  it('reports an exit status, not a timeout or a missing binary', () => {
    expect(exitCodeDrift({ code: 3 })).toEqual([
      { kind: 'unexpected-exit-code', path: 'exit', value: '3' },
    ]);
    expect(exitCodeDrift({ code: 'ENOENT' })).toEqual([]);
    expect(exitCodeDrift({ killed: true })).toEqual([]);
  });
});

describe('internal files (loose)', () => {
  it("doesn't report a job state without cliVersion (before the first turn)", () => {
    expect(checkJobState({ state: 'working' })).toEqual([]);
    expect(checkJobState({ cliVersion: '2.1.332', anything: 1 })).toEqual([]);
    expect(checkJobState({ cliVersion: 2 })).toEqual([{ kind: 'wrong-type', path: 'cliVersion' }]);
    expect(checkJobState({ cliVersion: 'next' })).toEqual([
      { kind: 'unparseable-output', path: 'cliVersion' },
    ]);
  });

  it("checks a job state's respawnFlags, which say what settings file the job starts on", () => {
    expect(checkJobState({ respawnFlags: ['--settings', '/u/t.json'] })).toEqual([]);
    expect(checkJobState({ respawnFlags: '--settings /u/t.json' })).toEqual([
      { kind: 'wrong-type', path: 'respawnFlags' },
    ]);
  });

  it("checks a job state's resumeSessionId, which says what session a sleeping job is in", () => {
    expect(checkJobState({ resumeSessionId: 's1' })).toEqual([]);
    expect(checkJobState({ resumeSessionId: 7 })).toEqual([
      { kind: 'wrong-type', path: 'resumeSessionId' },
    ]);
  });

  it("checks a job state's intent, the prompt a restart gives back", () => {
    expect(checkJobState({ intent: '' })).toEqual([]);
    expect(checkJobState({ intent: 7 })).toEqual([{ kind: 'wrong-type', path: 'intent' }]);
  });

  it("checks a job state's bridgeSessionId, which says remote control is on", () => {
    expect(checkJobState({ bridgeSessionId: 'cse_01Fg7zvdNgCrkbQxVGoxqVyk' })).toEqual([]);
    expect(checkJobState({ bridgeSessionId: 7 })).toEqual([
      { kind: 'wrong-type', path: 'bridgeSessionId' },
    ]);
    expect(checkJobState({ bridgeSessionId: 'bridge-01Fg' })).toEqual([
      { kind: 'unparseable-output', path: 'bridgeSessionId' },
    ]);
  });

  it('checks only the registry fields Dash reads', () => {
    expect(
      checkSessionEntry({ pid: 1, sessionId: 's', version: '2.1.332', peerFeatures: [] }),
    ).toEqual([]);
    expect(checkSessionEntry({ pid: '1' })).toEqual([{ kind: 'wrong-type', path: 'pid' }]);
  });

  it('knows the transcript entry types Claude Code writes, attachment included', () => {
    expect(checkTranscriptEntryType('attachment')).toEqual([]);
    expect(checkTranscriptEntryType('assistant')).toEqual([]);
    expect(checkTranscriptEntryType('brand-new')).toEqual([
      { kind: 'unknown-enum-value', path: 'type', value: 'brand-new' },
    ]);
    // Words, not a name: content.
    expect(checkTranscriptEntryType('my secret plan')).toEqual([
      { kind: 'unknown-enum-value', path: 'type' },
    ]);
    expect(checkTranscriptEntryType(7)).toEqual([{ kind: 'wrong-type', path: 'type' }]);
  });

  it('reports a model claudePricing prices as Sonnet by default', () => {
    const usage = { input_tokens: 1, output_tokens: 1, service_tier: 'standard' };
    expect(checkTranscriptUsage(usage, 'claude-opus-5-5')).toEqual([]);
    expect(checkTranscriptUsage(usage, '<synthetic>')).toEqual([]);
    expect(checkTranscriptUsage(usage, 'claude-fable-5-2')).toEqual([]);
    expect(checkTranscriptUsage(usage, 'claude-nova-1')).toEqual([
      { kind: 'unknown-enum-value', path: 'message.model', value: 'claude-nova-1' },
    ]);
    expect(checkTranscriptUsage({ input_tokens: '1', output_tokens: 1 }, undefined)).toEqual([
      { kind: 'wrong-type', path: 'message.usage.input_tokens' },
    ]);
  });

  it("checks a copied line's requestSessionId, which says whose the request is", () => {
    const usage = { input_tokens: 1, output_tokens: 1 };
    expect(checkTranscriptUsage(usage, 'claude-opus-5-5', 'session-1')).toEqual([]);
    expect(checkTranscriptUsage(usage, 'claude-opus-5-5', { id: 's' })).toEqual([
      { kind: 'wrong-type', path: 'requestSessionId' },
    ]);
  });
});

describe('installed_plugins.json', () => {
  it('passes a current file and reports a changed install entry, never naming the plugin', () => {
    const install = { scope: 'user', installPath: '/p/x/1.0.0', version: '1.0.0' };
    expect(checkInstalledPlugins({ version: 2, plugins: { 'x@m': [install] } })).toEqual([]);
    expect(checkInstalledPlugins({ version: 2, plugins: { 'x@m': [{ scope: 'user' }] } })).toEqual([
      { kind: 'missing-field', path: 'plugins.*[].installPath' },
    ]);
  });
});

describe('.claude.json', () => {
  it('passes a state file with or without projects, other keys and fields left alone', () => {
    const projects = { '/r': { hasTrustDialogAccepted: true, allowedTools: [] }, '/s': {} };
    expect(checkClaudeState({ numStartups: 3, projects })).toEqual([]);
    expect(checkClaudeState({ numStartups: 1 })).toEqual([]);
  });

  it('passes a login with or without its organization, and none; reports ids of another shape', () => {
    for (const oauthAccount of [
      { accountUuid: 'a', organizationUuid: 'o', userRateLimitTier: null },
      { accountUuid: 'a', organizationUuid: null },
      null,
    ]) {
      expect(checkClaudeState({ oauthAccount })).toEqual([]);
    }
    expect(checkClaudeState({ oauthAccount: { accountUuid: 7 } })).toEqual([
      { kind: 'wrong-type', path: 'oauthAccount.accountUuid' },
    ]);
  });

  it('reports a trust flag or a projects map of another shape, never naming the folder', () => {
    const projects = {
      '/r': { hasTrustDialogAccepted: 'yes' },
      '/s': { hasTrustDialogAccepted: 1 },
      '/t': 'trusted',
    };
    expect(checkClaudeState({ projects })).toEqual([
      { kind: 'wrong-type', path: 'projects.*.hasTrustDialogAccepted' },
      { kind: 'wrong-type', path: 'projects.*' },
    ]);
    expect(checkClaudeState({ projects: [] })).toEqual([{ kind: 'wrong-type', path: 'projects' }]);
  });
});
