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

  it('extracts tool_use and tool_result blocks', () => {
    const line = JSON.stringify({
      uuid: 'a2',
      type: 'assistant',
      timestamp: 't',
      message: {
        content: [
          { type: 'tool_use', id: 'tu_1', name: 'Bash', input: { command: 'ls' } },
          { type: 'tool_result', tool_use_id: 'tu_1', content: 'ok', is_error: false },
        ],
      },
    });
    const out = parseJsonlLine(line)!;
    expect(out.toolCalls).toEqual([{ id: 'tu_1', name: 'Bash', input: { command: 'ls' } }]);
    expect(out.toolResults).toEqual([{ toolUseId: 'tu_1', content: 'ok', isError: false }]);
  });
});
