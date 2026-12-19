import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { problemOf, toast } from '@renderer/platform';
import { deleteMemory } from '../actions';

vi.mock('@renderer/platform/toast', () => ({
  toast: { info: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn(), failure: vi.fn() },
}));

beforeEach(() => vi.mocked(toast.failure).mockClear());

const toasted = () => {
  const [title, error] = vi.mocked(toast.failure).mock.calls[0] ?? [];
  return { title, message: problemOf(error).message };
};

describe('deleteMemory', () => {
  it("toasts main's error on failure", async () => {
    const memoryDelete = vi.fn(() => Promise.resolve({ success: false, error: 'In use' }));
    vi.stubGlobal('window', {
      electronAPI: makeElectronApiMock({ 'memory:delete': memoryDelete }),
    });
    await deleteMemory('/code/app', 'note.md');
    expect(memoryDelete).toHaveBeenCalledWith({ projectPath: '/code/app', file: 'note.md' });
    expect(toasted()).toEqual({ title: 'Couldn’t delete the memory', message: 'In use' });
  });

  it('toasts the thrown error when the call itself fails', async () => {
    vi.stubGlobal('window', {
      electronAPI: makeElectronApiMock({
        'memory:delete': vi.fn(() => Promise.reject(new Error('gone'))),
      }),
    });
    await deleteMemory('/code/app', 'note.md');
    expect(toasted()).toEqual({ title: 'Couldn’t delete the memory', message: 'gone' });
  });
});
