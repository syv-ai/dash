import { beforeEach, describe, expect, it, vi } from 'vitest';
import { withChannels } from '@renderer/platform/__tests__/helpers/electronApiMock';

const h = vi.hoisted(() => ({
  api: {
    'git:index': vi.fn(),
    'git:discardFiles': vi.fn(),
    'git:gitignoreAdd': vi.fn(),
  },
  toastFailure: vi.fn(),
  refresh: vi.fn(() => Promise.resolve()),
}));
vi.mock('@renderer/platform', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@renderer/platform')>()),
  ipc: () => withChannels(h.api),
  toast: { failure: h.toastFailure },
}));
vi.mock('../gitStore', () => ({ gitStatus: { refresh: h.refresh } }));

const { addToGitignore, discardFiles, stageFiles } = await import('../actions');

const locked = { success: false, error: "Unable to create '/wt/.git/index.lock': File exists." };

beforeEach(() => vi.clearAllMocks());

describe('git actions', () => {
  it('say a failed stage, and read the status again', async () => {
    h.api['git:index'].mockResolvedValue(locked);
    await stageFiles('/wt', ['src/app.ts']);
    expect(h.toastFailure).toHaveBeenCalledWith(
      'Couldn’t stage app.ts',
      expect.objectContaining({ message: locked.error }),
    );
    expect(h.refresh).toHaveBeenCalledWith('/wt');
  });

  it('count the files of a failed discard of several', async () => {
    h.api['git:discardFiles'].mockResolvedValue(locked);
    await discardFiles('/wt', ['a.ts', 'b/c.ts']);
    expect(h.toastFailure).toHaveBeenCalledWith('Couldn’t discard 2 files', expect.anything());
  });

  it('say nothing when the stage goes through', async () => {
    h.api['git:index'].mockResolvedValue({ success: true });
    await stageFiles('/wt', ['a.ts']);
    expect(h.toastFailure).not.toHaveBeenCalled();
  });

  it('say a failed .gitignore add, and read the status again', async () => {
    h.api['git:gitignoreAdd'].mockResolvedValue({ success: false, error: 'read-only file system' });
    await addToGitignore('/wt', 'build/out.log');
    expect(h.toastFailure).toHaveBeenCalledWith(
      'Couldn’t add out.log to .gitignore',
      expect.objectContaining({ message: 'read-only file system' }),
    );
    expect(h.refresh).toHaveBeenCalledWith('/wt');
  });

  it("carry main's fix page to the toast", async () => {
    const link = 'https://aka.ms/ado-ssh-public-key-expired';
    h.api['git:index'].mockResolvedValue({ success: false, error: 'key expired', link });
    await stageFiles('/wt', ['a.ts']);
    expect(h.toastFailure).toHaveBeenCalledWith(
      'Couldn’t stage a.ts',
      expect.objectContaining({ message: 'key expired', link }),
    );
  });
});
