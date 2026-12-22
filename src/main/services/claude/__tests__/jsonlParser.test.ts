import { describe, it, expect } from 'vitest';
import { parseJsonlLine } from '../jsonlParser';
import { installDriftReporter } from '@main/claudeContract/driftReporter';
import type { DriftReport } from '@main/claudeContract/types';

/** A fresh in-memory drift reporter; the reports it was handed. */
function installReporter(): DriftReport[] {
  const sent: DriftReport[] = [];
  installDriftReporter({ dir: null, send: (r) => (sent.push(r), true) });
  return sent;
}

describe('parseJsonlLine', () => {
  it('returns null for empty / whitespace-only lines', () => {
    expect(parseJsonlLine('')).toBeNull();
    expect(parseJsonlLine('   ')).toBeNull();
    expect(parseJsonlLine('\n\t')).toBeNull();
  });

  it('returns null for malformed JSON', () => {
    expect(parseJsonlLine('not json')).toBeNull();
    expect(parseJsonlLine('{"unterminated')).toBeNull();
  });

  it('returns null for JSON that is no object', () => {
    for (const line of ['null', '1', '"text"', '[]']) expect(parseJsonlLine(line)).toBeNull();
  });

  it('returns null for entries without a uuid', () => {
    expect(parseJsonlLine(JSON.stringify({ type: 'assistant', timestamp: 'now' }))).toBeNull();
  });

  it('skips attachment entries without reporting drift', () => {
    const sent = installReporter();
    const line = {
      uuid: 'x',
      type: 'attachment',
      version: '2.1.332',
      attachment: { type: 'date' },
    };
    expect(parseJsonlLine(JSON.stringify(line))).toBeNull();
    expect(sent).toEqual([]);
  });

  it('returns null for an unknown entry type and reports it once per version', () => {
    const sent = installReporter();
    const line = JSON.stringify({ uuid: 'x', type: 'something-new', version: '2.1.400' });
    expect(parseJsonlLine(line)).toBeNull();
    expect(parseJsonlLine(line)).toBeNull();
    expect(sent).toEqual([
      {
        kind: 'unknown-enum-value',
        path: 'type',
        value: 'something-new',
        source: 'transcript',
        claudeVersion: '2.1.400',
      },
    ]);
  });

  it('parses a minimal assistant entry', () => {
    const line = JSON.stringify({
      uuid: 'a1',
      type: 'assistant',
      timestamp: '2025-01-01T00:00:00Z',
      message: { role: 'assistant', content: [{ type: 'text', text: 'hi' }] },
    });
    const out = parseJsonlLine(line);
    expect(out).not.toBeNull();
    expect(out!.uuid).toBe('a1');
    expect(out!.type).toBe('assistant');
    expect(out!.role).toBe('assistant');
  });

  it.each([
    ['content that is an object', { content: {} }],
    ['content that holds null', { content: [null] }],
    ['a model that is no string', { content: [], model: 5 }],
  ])('takes a line with %s, its usage kept', (_, message) => {
    const usage = { input_tokens: 5, output_tokens: 1 };
    const line = { uuid: 'a', type: 'assistant', version: 5, message: { ...message, usage } };
    expect(parseJsonlLine(JSON.stringify(line))).toMatchObject({ uuid: 'a', usage });
  });
});
