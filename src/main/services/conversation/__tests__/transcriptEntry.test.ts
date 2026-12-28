import { describe, expect, it } from 'vitest';
import { installDriftReporter } from '@main/claudeContract/driftReporter';
import type { DriftReport } from '@main/claudeContract/types';
import { transcriptEntry } from '../transcriptEntry';

/* Lines as Claude Code 2.1.358 writes them, less the fields not read here. */

const read = (line: object) => transcriptEntry(JSON.stringify({ uuid: 'u2', ...line }));
const blocks = (line: object) => read(line)?.blocks;
const user = (content: unknown, rest: object = {}) =>
  blocks({ type: 'user', parentUuid: 'u1', message: { role: 'user', content }, ...rest });
const toolResult = (content: string, rest: object = {}, isError = false) =>
  user([{ type: 'tool_result', tool_use_id: 'toolu_1', content, is_error: isError }], rest);
const line = (content: object) => ({
  type: 'assistant',
  timestamp: '2026-12-26T10:20:44.690Z',
  parentUuid: 'u1',
  message: { id: 'msg_1', role: 'assistant', content: [content] },
});
const whole = (text: string) => ({ text, cut: 0 });

describe('transcriptEntry', () => {
  it("reads Claude's words and calls, and the message they share", () => {
    expect(read(line({ type: 'text', text: 'Done.' }))).toEqual({
      id: 'u2',
      parent: 'u1',
      message: 'msg_1',
      at: Date.UTC(2026, 11, 26, 10, 20, 44, 690),
      copiedFrom: null,
      blocks: [{ kind: 'claude', text: whole('Done.') }],
    });
    expect(
      read({ ...line({ type: 'text', text: 'Done.' }), requestSessionId: 's1' }),
    ).toMatchObject({
      copiedFrom: 's1',
    });
    expect(
      blocks(
        line({
          type: 'tool_use',
          id: 'toolu_1',
          name: 'Bash',
          input: { description: 'List files', command: 'git ls-files\necho ok' },
        }),
      ),
    ).toEqual([
      {
        kind: 'tool',
        callId: 'toolu_1',
        name: 'Bash',
        input: {
          title: 'git ls-files',
          command: whole('git ls-files\necho ok'),
          text: whole('description: List files'),
        },
      },
    ]);
    expect(blocks(line({ type: 'thinking', thinking: '' }))).toEqual([]);
  });

  it('keeps a line whose time it cannot read', () => {
    const said = { type: 'user', message: { content: 'hi' } };
    expect(read(said)).toMatchObject({ at: null, blocks: [{ kind: 'you' }] });
    expect(read({ ...said, timestamp: 5 })).toMatchObject({ at: null, blocks: [{ kind: 'you' }] });
  });

  it('tells a call that failed from one the person declined', () => {
    expect(toolResult('README.md')).toMatchObject([{ callId: 'toolu_1', outcome: 'done' }]);
    expect(toolResult('Exit code 1', {}, true)).toMatchObject([{ outcome: 'failed' }]);
    const denied = { toolUseResult: 'User rejected tool use', toolDenialKind: 'user-rejected' };
    expect(toolResult("The user doesn't want to proceed", denied, true)).toMatchObject([
      { outcome: 'declined' },
    ]);
  });

  it('shows what the person added as they let a call run', () => {
    const result = { type: 'tool_result', tool_use_id: 'toolu_1', content: 'ok' };
    expect(user([result, { type: 'text', text: 'use a better name' }])).toMatchObject([
      { kind: 'result', outcome: 'done' },
      { kind: 'you', text: whole('use a better name') },
    ]);
  });

  it('reads what the person was asked and answered', () => {
    const input = { questions: [{ question: 'Which colour?', header: 'Colour', options: [] }] };
    expect(
      blocks(line({ type: 'tool_use', id: 'a', name: 'AskUserQuestion', input })),
    ).toMatchObject([{ input: { questions: [{ name: 'Colour', text: 'Which colour?' }] } }]);
    const toolUseResult = {
      answers: { 'Which colour?': 'Red' },
      annotations: { 'Which colour?': { notes: 'dark' } },
    };
    expect(toolResult('Your questions have been answered', { toolUseResult })).toMatchObject([
      { answers: [{ question: 'Which colour?', text: 'Red', note: 'dark' }] },
    ]);
  });

  it('reads a plan as it was asked leave for, and as it was approved', () => {
    const input = { plan: '# Plan', planFilePath: '/p.md' };
    expect(blocks(line({ type: 'tool_use', id: 'a', name: 'ExitPlanMode', input }))).toMatchObject([
      { input: { plan: whole('# Plan') } },
    ]);
    expect(toolResult('Approved', { toolUseResult: { plan: '# Mine' } })).toMatchObject([
      { plan: whole('# Mine') },
    ]);
  });

  it('reads what an edit changed, and what a shell command changed by file', () => {
    const hunks = [{ oldStart: 1, lines: ['-a', '+b'] }];
    expect(toolResult('ok', { toolUseResult: { structuredPatch: hunks } })).toMatchObject([
      { patches: [{ file: null, lines: ['-a', '+b'], add: 1, del: 1, at: null }] },
    ]);
    const shell = { stdout: '', bashEditDiff: { files: [{ filePath: '/r/a.js', hunks }] } };
    expect(toolResult('ok', { toolUseResult: shell })).toMatchObject([
      { patches: [{ file: '/r/a.js', lines: ['-a', '+b'], add: 1, del: 1, at: null }] },
    ]);
  });

  it('counts all a long patch changed, and says where its first change is', () => {
    const lines = [' a', ' b', '-c', ...Array.from({ length: 500 }, () => '+d')];
    const structuredPatch = [{ newStart: 10, lines }];
    const [result] = toolResult('ok', { toolUseResult: { structuredPatch } }) ?? [];
    expect(result).toMatchObject({ patches: [{ add: 500, del: 1, at: 12 }] });
  });

  it('cuts a long output and says by how much, its colours dropped', () => {
    expect(toolResult('\u001b[32mok\u001b[0m')).toMatchObject([{ output: whole('ok') }]);
    const [cut] = toolResult('x'.repeat(20_005)) ?? [];
    expect(cut).toMatchObject({ output: { text: 'x'.repeat(20_000), cut: 5 } });
  });

  it('reads what the person typed: a message, a command, a shell line', () => {
    expect(user('Make it retry')).toEqual([
      { kind: 'you', text: whole('Make it retry'), images: 0 },
    ]);
    expect(user([{ type: 'image', source: {} }])).toEqual([
      { kind: 'you', text: whole(''), images: 1 },
    ]);
    expect(
      user('<command-name>/model</command-name>\n<command-args>opus</command-args>'),
    ).toMatchObject([{ text: whole('/model opus') }]);
    expect(
      user('look:\n\n<pasted_content id="7f97">\nrow 1\nrow 2\n</pasted_content id="7f97">\n'),
    ).toMatchObject([{ text: whole('look:\nrow 1\nrow 2') }]);
    expect(user('<bash-input>ls</bash-input>')).toMatchObject([{ text: whole('! ls') }]);
    expect(user('<bash-stdout>a.js</bash-stdout><bash-stderr></bash-stderr>')).toEqual([
      { kind: 'output', of: 'shell', text: whole('a.js') },
    ]);
    expect(user('<local-command-stdout>Turned on plan mode</local-command-stdout>')).toEqual([
      { kind: 'output', of: 'command', text: whole('Turned on plan mode') },
    ]);
  });

  // Each as Claude Code 2.1.358 printed it when its dialog was closed.
  it.each([
    '(no content)',
    'Artifacts panel closed',
    'Status dialog dismissed',
    'MCP dialog dismissed',
    'Theme picker dismissed',
    'Resume cancelled',
    'Export cancelled',
    'Cancelled',
    'No changes',
    'Closed memory',
    'Login interrupted',
    'Did not add a working directory.',
    'Kept model as `Opus 5.6`',
    'Auto-compact window for Opus 5.6 unchanged: auto (400k tokens)',
  ])('shows nothing for a dialog closed without a choice: %s', (nothing) => {
    expect(user(`<local-command-stdout>${nothing}</local-command-stdout>`)).toEqual([]);
  });

  it('shows what a choice in a dialog did', () => {
    const did = 'Set model to `Opus 5.6 (default)` and saved as your default for new sessions';
    expect(user(`<local-command-stdout>${did}</local-command-stdout>`)).toEqual([
      { kind: 'output', of: 'command', text: whole(did) },
    ]);
  });

  it("shows another session's message, and nothing Claude Code tells Claude on its own", () => {
    expect(user('Caveat: …', { isMeta: true })).toEqual([]);
    const report = '## Context Usage\n\n**Tokens:** 44.3k / 400k (11%)';
    expect(user(report, { isMeta: true })).toEqual([
      { kind: 'context', text: whole(report), report: null },
    ]);
    const origin = { kind: 'peer', name: 'lead', body: 'Rebase first' };
    expect(user('<message>Rebase first</message>', { isMeta: true, origin })).toEqual([
      { kind: 'notice', text: 'Message from lead', detail: whole('Rebase first') },
    ]);
  });

  it('shows a message sent while Claude worked', () => {
    const attachment = { type: 'queued_command', prompt: 'And the docs' };
    expect(blocks({ type: 'attachment', attachment })).toMatchObject([
      { kind: 'you', text: whole('And the docs') },
    ]);
  });

  it('links a compaction to what it follows, and folds its summary', () => {
    expect(
      read({
        type: 'system',
        subtype: 'compact_boundary',
        parentUuid: null,
        logicalParentUuid: 'u1',
        content: 'Conversation compacted',
      }),
    ).toMatchObject({
      parent: 'u1',
      blocks: [{ kind: 'notice', text: 'Conversation compacted', detail: null }],
    });
    expect(user('This session is being continued…', { isCompactSummary: true })).toMatchObject([
      { kind: 'notice', detail: whole('This session is being continued…') },
    ]);
  });

  it('says where the session is once Remote Control is on, which its command prints nothing of', () => {
    const text = '/remote-control is active · Continue here or at https://claude.ai/code/x';
    const entry = { type: 'system', subtype: 'bridge_status', content: text };
    expect(blocks(entry)).toEqual([{ kind: 'notice', text, detail: null }]);
  });

  it('keeps an unknown line for its link, and drops what is no part of the chain', () => {
    expect(read({ type: 'news', parentUuid: 'u1' })).toMatchObject({ parent: 'u1', blocks: [] });
    expect(read({ type: 'user', isSidechain: true })).toBeNull();
    expect(transcriptEntry('{"type":"mode","mode":"plan"}')).toBeNull();
    expect(transcriptEntry('{"uuid":"u2","ty')).toBeNull();
  });

  it('knows a result that only says a background task was started', () => {
    const taskOf = (toolUseResult: object) =>
      toolResult('Started', { toolUseResult })?.flatMap((b) =>
        b.kind === 'result' ? b.taskId : 0,
      );
    expect(taskOf({ isAsync: true, status: 'async_launched', agentId: 'a1' })).toEqual(['a1']);
    expect(taskOf({ stdout: '', stderr: '', backgroundTaskId: 'b1' })).toEqual(['b1']);
    // A subagent that was waited for.
    expect(taskOf({ status: 'completed', agentId: 'a1' })).toEqual([null]);
  });

  it('reads how a background task stands from what is told of it', () => {
    const told = (said: ReturnType<typeof blocks>) =>
      said?.flatMap((b) => (b.kind === 'task' ? [`${b.taskId} ${b.state}`] : []));
    const notice = (head: string, own = '') =>
      told(
        user(`<task-notification>\n${head}\n<summary>It</summary>\n${own}</task-notification>`, {
          origin: { kind: 'task-notification' },
        }),
      );
    const a1 = '<task-id>a1</task-id>';
    expect(notice(`${a1}\n<tool-use-id>toolu_1</tool-use-id>\n<status>completed</status>`)).toEqual(
      ['a1 done'],
    );
    // One that ended again, by its own task alone.
    expect(notice(`${a1}\n<status>failed</status>`)).toEqual(['a1 failed']);
    expect(notice(`${a1}\n<status>killed</status>`)).toEqual(['a1 stopped']);
    // Those a session's end took with it, told as it is resumed.
    expect(notice(`${a1}\n<task-id>b1</task-id>\n<status>stopped</status>`)).toEqual([
      'a1 stopped',
      'b1 stopped',
    ]);
    // It was started again, or an event of it.
    expect(notice(a1, '<event><status>completed</status><task-id>x</task-id></event>')).toEqual([
      'a1 running',
    ]);
    expect(
      told(toolResult('Sent', { toolUseResult: { success: true, resumedAgentId: 'a1' } })),
    ).toEqual(['a1 running']);
    // A shell command stopped so is told of nowhere else.
    expect(
      told(toolResult('Stopped', { toolUseResult: { task_id: 'b1', task_type: 'local_bash' } })),
    ).toEqual(['b1 stopped']);
  });

  it("reports a shape it doesn't know once per version, and draws the rest", () => {
    const sent: DriftReport[] = [];
    installDriftReporter({ dir: null, send: (report) => (sent.push(report), true) });
    const content = [{ type: 'hologram' }, { type: 'text', text: 'Done.' }];
    const said = { type: 'assistant', message: { content } };
    for (const version of ['2.1.900', '2.1.900', '2.1.901']) {
      expect(blocks({ ...said, version })).toEqual([{ kind: 'claude', text: whole('Done.') }]);
    }
    expect(read({ type: 'user', message: 'hi', version: 9 })).toBeNull();
    const unknown = { source: 'transcript', kind: 'unknown-enum-value', value: 'hologram' };
    const at = 'message.content[].type';
    expect(sent).toEqual([
      { ...unknown, path: at, claudeVersion: '2.1.900' },
      { ...unknown, path: at, claudeVersion: '2.1.901' },
      { source: 'transcript', kind: 'wrong-type', path: 'message', claudeVersion: 'unknown' },
    ]);
  });
});
