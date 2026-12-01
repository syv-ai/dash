import { vi } from 'vitest';

/*
 * `vi.mock('@main/utils/broadcast')` in a test: vitest's Electron has no
 * BrowserWindow, so `broadcast` reaches no window; `sendTo` stays real, as a
 * test's fake owner checks what it was sent.
 */
export { sendTo } from '../broadcast';
export const broadcast = vi.fn();
