import { describe, expect, it, vi } from 'vitest';
import { makeElectronApiMock } from './helpers/electronApiMock';
import { pickFolder } from '../fileActions';

const answering = (response: { success: boolean; data?: string[]; error?: string }) =>
  vi.stubGlobal('window', {
    electronAPI: makeElectronApiMock({
      'app:showOpenDialog': vi.fn(() => Promise.resolve(response)),
    }),
  });

describe('pickFolder', () => {
  it('resolves with the first folder chosen', async () => {
    answering({ success: true, data: ['/code/app', '/code/other'] });
    expect(await pickFolder()).toBe('/code/app');
  });

  it('resolves with null when the picker is cancelled or fails', async () => {
    answering({ success: true, data: [] });
    expect(await pickFolder()).toBeNull();
    answering({ success: false, error: 'No window' });
    expect(await pickFolder()).toBeNull();
  });
});
