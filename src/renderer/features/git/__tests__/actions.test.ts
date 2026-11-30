import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  api: {
    gitStageFiles: vi.fn(),
    gitDiscardFiles: vi.fn(),
  },
  toastError: vi.fn(),
  refresh: vi.fn(() => Promise.resolve()),
}));
vi.mock('@renderer/platform', () => ({ ipc: () => h.api, toast: { error: h.toastError } }));
vi.mock('../gitStore', () => ({ gitStatus: { refresh: h.refresh } }));

const { discardFiles, stageFiles } = await import('../actions');

const locked = { success: false, error: "Unable to create '/wt/.git/index.lock': File exists." };

beforeEach(() => vi.clearAllMocks());

describe('git actions', () => {
  it('say a failed stage, and read the status again', async () => {
    h.api.gitStageFiles.mockResolvedValue(locked);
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
    h.api.gitStageFiles.mockResolvedValue({ success: true });
    await stageFiles('/wt', ['a.ts']);
    expect(h.toastError).not.toHaveBeenCalled();
  });
});
