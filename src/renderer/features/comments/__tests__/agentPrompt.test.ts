import { describe, it, expect } from 'vitest';
import { buildAgentPrompt, buildCommentPrompt, type PromptComment } from '../agentPrompt';

const pc = (over: Partial<PromptComment>) =>
  ({
    id: 'c',
    filePath: 'a.ts',
    startLine: 1,
    endLine: 1,
    text: 'note',
    viewScope: 'live',
    ...over,
  }) as PromptComment;

describe('buildAgentPrompt', () => {
  it('puts the head, then each item: location, fenced code when given, body', () => {
    expect(
      buildAgentPrompt('Head', [
        { location: 'a.ts:1', body: 'one' },
        { location: 'b.ts:2', code: { language: 'ts', text: 'x()' }, body: 'two' },
      ]),
    ).toBe('Head\n\na.ts:1\none\n\nb.ts:2\n```ts\nx()\n```\ntwo');
  });
});

describe('buildCommentPrompt', () => {
  it('returns null when no ids selected', () => {
    expect(
      buildCommentPrompt({ ids: [], byFile: {}, currentFilePath: 'a.ts', currentScope: 'live' }),
    ).toBeNull();
  });

  it('formats a single comment with path:line header', () => {
    const out = buildCommentPrompt({
      ids: ['c'],
      byFile: { 'a.ts': [pc({ id: 'c', startLine: 3, endLine: 3, text: 'fix this' })] },
      currentFilePath: 'a.ts',
      currentScope: 'live',
    });
    expect(out).toBe('a.ts:3:\nfix this');
  });

  it('uses a range header and orders the current file first', () => {
    const out = buildCommentPrompt({
      ids: ['x', 'y'],
      byFile: {
        'z.ts': [pc({ id: 'y', filePath: 'z.ts', startLine: 1, endLine: 2, text: 'other' })],
        'a.ts': [pc({ id: 'x', filePath: 'a.ts', startLine: 5, endLine: 7, text: 'current' })],
      },
      currentFilePath: 'a.ts',
      currentScope: 'live',
    });
    expect(out).toBe('a.ts:5-7:\ncurrent\n\nz.ts:1-2:\nother');
  });

  it('embeds a fenced code excerpt + language for the current file when provided', () => {
    const out = buildCommentPrompt({
      ids: ['x'],
      byFile: { 'a.ts': [pc({ id: 'x', startLine: 2, endLine: 2, text: 'see code' })] },
      currentFilePath: 'a.ts',
      currentScope: 'live',
      currentFile: { language: 'typescript', codeForId: () => 'const a = 1;' },
    });
    expect(out).toBe('a.ts:2:\n```typescript\nconst a = 1;\n```\nsee code');
  });

  it("labels a PR's note and review comment with the PR", () => {
    const out = buildCommentPrompt({
      ids: ['n', 'c'],
      byFile: {
        'a.ts': [
          pc({ id: 'n', startLine: 2, endLine: 2, text: 'watch', viewScope: 'pr:ado:7' }),
          pc({
            id: 'c',
            startLine: 3,
            endLine: 3,
            text: 'rename',
            viewScope: 'pr:ado:7',
            kind: 'comment',
          }),
        ],
      },
      currentFilePath: 'b.ts',
      currentScope: 'pr:ado:7',
    });
    expect(out).toBe('a.ts:2: (PR #7)\nwatch\n\na.ts:3: (PR #7 review comment)\nrename');
  });

  it('labels a commit-scoped comment and skips code enrichment when scope differs', () => {
    const out = buildCommentPrompt({
      ids: ['x'],
      byFile: {
        'a.ts': [
          pc({ id: 'x', startLine: 4, endLine: 4, text: 'old', viewScope: 'commit:abcdef123' }),
        ],
      },
      currentFilePath: 'a.ts',
      currentScope: 'live',
      // codeForId would throw if called — proves enrichment is skipped on scope mismatch.
      currentFile: {
        language: 'typescript',
        codeForId: () => {
          throw new Error('should not enrich a different scope');
        },
      },
    });
    expect(out).toBe('a.ts:4: (commit abcdef1)\nold');
  });

  it('places one on the whole file as `path (file):`, with no code, ahead of its lines', () => {
    const out = buildCommentPrompt({
      ids: ['f', 'l'],
      byFile: {
        'a.ts': [
          pc({
            id: 'f',
            startLine: null,
            endLine: null,
            text: 'split this',
            viewScope: 'pr:github:4',
            kind: 'comment',
          }),
          pc({ id: 'l', startLine: 2, endLine: 2, text: 'here' }),
        ],
      },
      currentFilePath: 'a.ts',
      currentScope: 'live',
      currentFile: { language: 'typescript', codeForId: () => 'x()' },
    });
    expect(out).toBe(
      'a.ts (file): (PR #4 review comment)\nsplit this\n\na.ts:2:\n```typescript\nx()\n```\nhere',
    );
  });
});
