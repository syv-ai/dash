import { describe, expect, it } from 'vitest';
import {
  clampMemoryWarningGb,
  healthLevel,
  memoryWarningDefaultGb,
  type MemoryPressure,
  isLeftRunning,
} from '../systemHealth';

const level = (totalBytes: number, pressure: MemoryPressure | null) =>
  healthLevel({ totalBytes, thresholdBytes: 1000, pressure });

describe('healthLevel', () => {
  it('is ok under the threshold with no pressure', () => {
    expect(level(999, 'normal')).toBe('ok');
    expect(level(0, null)).toBe('ok');
  });

  it('warns at or past the threshold', () => {
    expect(level(1000, 'normal')).toBe('warn');
    expect(level(5000, null)).toBe('warn');
  });

  it('warns under macOS warn pressure, even under the threshold', () => {
    expect(level(10, 'warn')).toBe('warn');
  });

  it('is critical under critical pressure, wherever usage is', () => {
    expect(level(10, 'critical')).toBe('critical');
    expect(level(5000, 'critical')).toBe('critical');
  });
});

describe('memoryWarningDefaultGb', () => {
  it('is 6 GB for macOS footprint and stays 8 GB where RSS or working set is measured', () => {
    expect(memoryWarningDefaultGb(true)).toBe(6);
    expect(memoryWarningDefaultGb(false)).toBe(8);
  });
});

describe('clampMemoryWarningGb', () => {
  it("gives a garbage value the given platform's default", () => {
    expect(clampMemoryWarningGb(NaN, true)).toBe(6);
    expect(clampMemoryWarningGb(NaN, false)).toBe(8);
  });

  it('holds a value to the range in half-GB steps', () => {
    expect(clampMemoryWarningGb(0.1, true)).toBe(0.5);
    expect(clampMemoryWarningGb(3.3, false)).toBe(3.5);
    expect(clampMemoryWarningGb(999, true)).toBe(256);
  });
});

describe('isLeftRunning', () => {
  const age = 3_600;
  const bytes = 1024 ** 3;
  it.each([
    [age, bytes, true],
    [age - 1, bytes, false],
    [age, bytes - 1, false],
  ])('%d s and %d bytes: %s', (ageSec, memoryBytes, expected) => {
    expect(isLeftRunning({ ageSec, memoryBytes })).toBe(expected);
  });
});
