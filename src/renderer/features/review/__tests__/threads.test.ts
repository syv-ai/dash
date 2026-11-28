import { describe, expect, it } from 'vitest';
import type { PrReviewThread } from '@shared/types';
import { threadLocation } from '../threads';

const thread = (id: string, over: Partial<PrReviewThread> = {}): PrReviewThread => ({
  id,
  path: 'src/a.ts',
  line: 12,
  startLine: null,
  side: 'RIGHT',
  isOutdated: false,
  resolved: false,
  comments: [],
  ...over,
});

describe('threadLocation', () => {
  it('names the file and line range, or why it has none', () => {
    expect(threadLocation(thread('T', { startLine: 10 }))).toBe('src/a.ts:10-12');
    expect(threadLocation(thread('T'))).toBe('src/a.ts:12');
    expect(threadLocation(thread('T', { line: null, isOutdated: true }))).toBe(
      'src/a.ts (outdated)',
    );
    expect(threadLocation(thread('T', { side: 'LEFT' }))).toBe('src/a.ts:12 (removed line)');
    expect(threadLocation(thread('T', { line: null }))).toBe('src/a.ts (file)');
  });
});
