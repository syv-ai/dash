import { describe, it, expect } from 'vitest';
import { parseClaudeVersion, compareClaudeVersions } from '../claudeVersions';

describe('Claude Code version parsing', () => {
  it('parses the leading M.m.p of `claude --version` output', () => {
    expect(parseClaudeVersion('2.1.278 (Claude Code)')).toEqual([2, 1, 278]);
    expect(parseClaudeVersion('10.0.1')).toEqual([10, 0, 1]);
    expect(parseClaudeVersion('v2.1.278')).toBeNull();
    expect(parseClaudeVersion('')).toBeNull();
    expect(parseClaudeVersion(null)).toBeNull();
  });

  it('orders versions numerically, not lexically', () => {
    expect(compareClaudeVersions([2, 1, 9], [2, 1, 10])).toBe(-1);
    expect(compareClaudeVersions([2, 2, 0], [2, 1, 999])).toBe(1);
    expect(compareClaudeVersions([3, 0, 0], [2, 9, 9])).toBe(1);
    expect(compareClaudeVersions([2, 1, 257], [2, 1, 257])).toBe(0);
  });
});
