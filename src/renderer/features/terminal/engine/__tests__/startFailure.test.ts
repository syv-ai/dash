import { describe, it, expect } from 'vitest';
import { clackBlock } from '../clackLines';
import { startFailureBlock } from '../startFailure';

describe('startFailureBlock', () => {
  it('writes nothing for a start that succeeded or was cancelled', () => {
    expect(startFailureBlock({ success: true }, false)).toBeNull();
    expect(startFailureBlock({ success: false, code: 'CANCELLED', error: 'x' }, false)).toBeNull();
  });

  it('names an unsupported CLI, with a fallback reason', () => {
    expect(startFailureBlock({ success: false, code: 'UNSUPPORTED_CLI', error: 'v1' }, false)).toBe(
      clackBlock('error', 'Cannot start the task session.', 'v1'),
    );
    expect(startFailureBlock({ success: false, code: 'UNSUPPORTED_CLI' }, false)).toBe(
      clackBlock('error', 'Cannot start the task session.', 'Unsupported CLI'),
    );
  });

  it('tells a dev build to rebuild a native module and a packaged one to reinstall', () => {
    const resp = { success: false, error: '[native module] bad ABI' };
    expect(startFailureBlock(resp, true)).toBe(
      clackBlock(
        'error',
        'Terminal failed to start: native module error.',
        'Rebuild native modules with: pnpm run rebuild',
        '[native module] bad ABI',
      ),
    );
    expect(startFailureBlock(resp, false)).toContain('Reinstall Dash to repair it.');
  });

  it('points any other failure at Restart', () => {
    expect(startFailureBlock({ success: false, error: 'refused' }, false)).toBe(
      clackBlock(
        'error',
        'Could not start the Claude session.',
        'refused',
        'Use Restart in the task menu to try again.',
      ),
    );
    expect(startFailureBlock({ success: false }, false)).toBe(
      clackBlock(
        'error',
        'Could not start the Claude session.',
        'Use Restart in the task menu to try again.',
      ),
    );
  });
});
