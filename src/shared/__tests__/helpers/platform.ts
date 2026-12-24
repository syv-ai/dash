import { afterEach, beforeEach } from 'vitest';

const descriptor = Object.getOwnPropertyDescriptor(process, 'platform')!;
const onWindows = descriptor.value === 'win32';

/**
 * For `skipIf`: the test is of something Windows doesn't have, named by `what`
 * (`it.skipIf(windowsLacks('file modes'))`).
 */
export const windowsLacks = (_what: string): boolean => onWindows;

/**
 * For `skipIf`: the test fails on Windows because Dash does, by the fault named.
 * Whoever mends the fault takes the skip away.
 */
export const brokenOnWindows = (_fault: string): boolean => onWindows;

/**
 * Runs the tests of this file (or `describe`) as on `name`, for what Dash does
 * differently per platform and the test isn't about. Paths stay the host's:
 * Node picks `path` before a test runs.
 */
export function pinPlatform(name: NodeJS.Platform): void {
  beforeEach(() => {
    Object.defineProperty(process, 'platform', { ...descriptor, value: name });
  });
  afterEach(() => {
    Object.defineProperty(process, 'platform', descriptor);
  });
}
