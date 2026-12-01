import { describe, expect, it } from 'vitest';
import { osOf } from '../os';

describe('osOf', () => {
  it("reads Chromium's navigator.platform names", () => {
    expect(osOf('MacIntel')).toBe('darwin');
    expect(osOf('Win32')).toBe('win32');
    expect(osOf('Linux x86_64')).toBe('linux');
    expect(osOf('Linux aarch64')).toBe('linux');
  });

  it('takes an unknown or missing name as Linux', () => {
    expect(osOf('')).toBe('linux');
  });
});
