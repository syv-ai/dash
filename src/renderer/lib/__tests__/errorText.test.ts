import { describe, expect, it } from 'vitest';
import { errorText } from '../errorText';

describe('errorText', () => {
  it("shows an Error's message, without its name", () => {
    expect(errorText(new Error('git init failed: no space'))).toBe('git init failed: no space');
  });

  it('shows anything else as a string, or the fallback when given', () => {
    expect(errorText('timed out')).toBe('timed out');
    expect(errorText(42)).toBe('42');
    expect(errorText({ code: 1 }, 'Retry failed')).toBe('Retry failed');
  });
});
