import { describe, expect, it, vi } from 'vitest';
import { WIZARDS } from '@shared/wizards';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { readWizardsDone } from '../actions';

const answering = (response: { success: boolean; data?: boolean; error?: string }) =>
  vi.stubGlobal('window', {
    electronAPI: makeElectronApiMock({ wizardCompleted: vi.fn(() => Promise.resolve(response)) }),
  });
const every = (done: boolean) => Object.fromEntries(WIZARDS.map((w) => [w.id, done]));

describe('readWizardsDone', () => {
  it("reads each wizard's artifact", async () => {
    answering({ success: true, data: true });
    expect(await readWizardsDone('/code/app')).toEqual(every(true));
  });

  it('counts a wizard whose read fails as not done', async () => {
    answering({ success: false, error: 'unreadable' });
    expect(await readWizardsDone('/code/app')).toEqual(every(false));
  });
});
