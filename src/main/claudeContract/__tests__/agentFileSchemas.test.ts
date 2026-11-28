import { describe, expect, it } from 'vitest';
import { checkScratchpadDir } from '../agentFileSchemas';

describe('checkScratchpadDir', () => {
  it('accepts the documented shape, and a payload without one', () => {
    const dir = '/private/tmp/claude-501/-r/abc/scratchpad';
    expect(checkScratchpadDir({ scratchpad_dir: dir, session_id: 'abc' })).toEqual([]);
    expect(checkScratchpadDir({ session_id: 'abc' })).toEqual([]);
  });

  it('reports a dir not under its session, or not a path', () => {
    expect(
      checkScratchpadDir({
        scratchpad_dir: '/tmp/claude-501/-r/other/scratchpad',
        session_id: 'abc',
      }),
    ).toEqual([{ kind: 'unparseable-output', path: 'scratchpad_dir' }]);
    expect(checkScratchpadDir({ scratchpad_dir: '/tmp/x/abc/pad', session_id: 'abc' })).toEqual([
      { kind: 'unparseable-output', path: 'scratchpad_dir' },
    ]);
    expect(checkScratchpadDir({ scratchpad_dir: 'scratchpad' })).toEqual([
      { kind: 'wrong-type', path: 'scratchpad_dir' },
    ]);
  });
});
