import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  api: {
    gitIndex: vi.fn(),
    gitDiscardFiles: vi.fn(),
    gitignoreAdd: vi.fn(),
  },
  toastError: vi.fn(),
  refresh: vi.fn(() => Promise.resolve()),
}));
vi.mock('@renderer/platform', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@renderer/platform')>()),
  ipc: () => h.api,
  toast: { error: h.toastError },
}));
vi.mock('../gitStore', () => ({ gitStatus: { refresh: h.refresh } }));

const { addToGitignore, discardFiles, stageFiles } = await import('../actions');

const locked = { success: false, error: "Unable to create '/wt/.git/index.lock': File exists." };

beforeEach(() => vi.clearAllMocks());

describe('git actions', () => {
  it('say a failed stage, and read the status again', async () => {
    h.api.gitIndex.mockResolvedValue(locked);
    await stageFiles('/wt', ['src/app.ts']);
    expect(h.toastError).toHaveBeenCalledWith('Couldn’t stage app.ts', {
      description: locked.error,
    });
    expect(h.refresh).toHaveBeenCalledWith('/wt');
  });

  it('count the files of a failed discard of several', async () => {
    h.api.gitDiscardFiles.mockResolvedValue(locked);
    await discardFiles('/wt', ['a.ts', 'b/c.ts']);
    expect(h.toastError).toHaveBeenCalledWith('Couldn’t discard 2 files', expect.anything());
  });

  it('say nothing when the stage goes through', async () => {
    h.api.gitIndex.mockResolvedValue({ success: true });
    await stageFiles('/wt', ['a.ts']);
    expect(h.toastError).not.toHaveBeenCalled();
  });

  it('say a failed .gitignore add, and read the status again', async () => {
    h.api.gitignoreAdd.mockResolvedValue({ success: false, error: 'read-only file system' });
    await addToGitignore('/wt', 'build/out.log');
    expect(h.toastError).toHaveBeenCalledWith('Couldn’t add out.log to .gitignore', {
      description: 'read-only file system',
    });
    expect(h.refresh).toHaveBeenCalledWith('/wt');
  });

  it("carry main's fix page to the toast", async () => {
    const link = 'https://aka.ms/ado-ssh-public-key-expired';
    h.api.gitIndex.mockResolvedValue({ success: false, error: 'key expired', link });
    await stageFiles('/wt', ['a.ts']);
    expect(h.toastError).toHaveBeenCalledWith('Couldn’t stage a.ts', {
      description: 'key expired',
      link,
    });
  });
});
