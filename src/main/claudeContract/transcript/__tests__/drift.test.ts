import { readdirSync, readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { checkTranscriptLine } from '..';

const RECORDED = path.join(__dirname, '../../screenReader/__tests__/screens');

const drift = (line: object) => checkTranscriptLine({ uuid: 'u1', ...line }).findings;
const message = (type: string, ...content: unknown[]) => drift({ type, message: { content } });
const result = (toolUseResult: unknown) => drift({ type: 'user', toolUseResult });
const call = (name: string, input: object) =>
  message('assistant', { type: 'tool_use', id: 't1', name, input });

describe('drift in a transcript', () => {
  it.each(readdirSync(RECORDED).filter((file) => file.endsWith('.transcript.jsonl')))(
    'has none in the recorded %s',
    (file) => {
      const lines = readFileSync(path.join(RECORDED, file), 'utf8').trimEnd().split('\n');
      expect(lines.flatMap((line) => checkTranscriptLine(JSON.parse(line)).findings)).toEqual([]);
    },
  );

  it('is a line the conversation is read from in another shape', () => {
    expect(drift({ type: 'user', message: { content: { text: 'my words' } } })).toEqual([
      { kind: 'wrong-type', path: 'message.content' },
    ]);
    expect(drift({ type: 'assistant', uuid: undefined })).toEqual([
      { kind: 'missing-field', path: 'uuid' },
    ]);
  });

  it('is no line of another type, which is reported elsewhere, nor what is no line', () => {
    for (const other of [{ type: 'mode' }, { type: 'news', uuid: 7 }, {}, [], null, 'text', 1]) {
      expect(checkTranscriptLine(other).findings).toEqual([]);
    }
  });

  it('is a block of an unknown type, in a message, a queued one or a result', () => {
    const news = { type: 'hologram', text: 'my words' };
    const found = (at: string) => [
      { kind: 'unknown-enum-value', path: `${at}[].type`, value: 'hologram' },
    ];
    expect(message('assistant', { type: 'thinking' }, news)).toEqual(found('message.content'));
    expect(
      drift({ type: 'attachment', attachment: { type: 'queued_command', prompt: [news] } }),
    ).toEqual(found('attachment.prompt'));
    expect(message('user', { type: 'tool_result', tool_use_id: 't1', content: [news] })).toEqual(
      found('message.content[].content'),
    );
    expect(message('user', { type: 'my own words' })).toEqual([
      { kind: 'unknown-enum-value', path: 'message.content[].type' },
    ]);
  });

  it.each([
    [{ type: 'text', words: 'my words' }, 'missing-field', 'text'],
    [{ type: 'tool_use', name: 'Bash', input: {} }, 'missing-field', 'id'],
    [{ type: 'tool_use', id: 't1', name: 'Bash', input: 'ls' }, 'wrong-type', 'input'],
    [{ type: 'tool_result', content: 'my words' }, 'missing-field', 'tool_use_id'],
    [{ type: 'tool_result', tool_use_id: 't1', content: 7 }, 'wrong-type', 'content'],
  ])('is a block Dash draws in another shape: %j', (block, kind, at) => {
    expect(message('user', block)).toEqual([{ kind, path: `message.content[].${at}` }]);
  });

  it.each([
    [{ structuredPatch: 'diff' }, 'wrong-type', 'structuredPatch'],
    [{ structuredPatch: [{ newStart: 1 }] }, 'missing-field', 'structuredPatch[].lines'],
    [{ bashEditDiff: { files: {} } }, 'wrong-type', 'bashEditDiff.files'],
    [{ backgroundTaskId: 7 }, 'wrong-type', 'backgroundTaskId'],
    [{ resumedAgentId: 7 }, 'wrong-type', 'resumedAgentId'],
    [{ task_id: 'b1' }, 'missing-field', 'task_type'],
    [{ task_type: 'local_bash' }, 'missing-field', 'task_id'],
    [{ status: 'async_launched', id: 'a1' }, 'missing-field', 'agentId'],
    [{ questions: [{ question: 'Which?' }] }, 'missing-field', 'questions[].header'],
    [{ answers: { 'Which?': ['Red'] } }, 'wrong-type', 'answers.*'],
    [{ plan: { text: '# Plan' } }, 'wrong-type', 'plan'],
    [{ artifact_delete: { deleted: true } }, 'missing-field', 'artifact_delete.url'],
  ])('is a result with a key of ours in another shape: %j', (toolUseResult, kind, at) => {
    expect(result(toolUseResult)).toEqual([{ kind, path: `toolUseResult.${at}` }]);
  });

  it.each([
    ["another tool's", { stdout: '', matches: [1] }],
    ["a failed call's", 'Error: plan'],
    ["an MCP tool's", [{ type: 'text', text: 'plan' }]],
    ['none', null],
    ['one with nothing under our key', { plan: null, structuredPatch: null }],
    ['a workflow, launched as an agent is', { status: 'async_launched', taskId: 'w1' }],
    ['an agent that was waited for', { status: 'completed', agentId: 'a1' }],
  ])('is no result of %s', (_, toolUseResult) => {
    expect(result(toolUseResult)).toEqual([]);
  });

  it('is what a call puts to the person in another shape', () => {
    expect(call('AskUserQuestion', { questions: { first: 'Which?' } })).toEqual([
      { kind: 'wrong-type', path: 'message.content[].input.questions' },
    ]);
    expect(call('ExitPlanMode', { plan: ['# Plan'] })).toEqual([
      { kind: 'wrong-type', path: 'message.content[].input.plan' },
    ]);
  });

  it("is no input that lacks a field, nor another tool's", () => {
    expect(call('AskUserQuestion', { questions: [{ question: 'Which?' }] })).toEqual([]);
    expect(call('ExitPlanMode', {})).toEqual([]);
    expect(call('TodoWrite', { plan: 7, questions: 7 })).toEqual([]);
    expect(call('toString', { plan: 7 })).toEqual([]);
  });
});
