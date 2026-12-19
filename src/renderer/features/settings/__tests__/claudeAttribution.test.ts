import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { claudeAttribution } from '../resources';

interface Reply {
  path: string | undefined;
  resolve: (data: string | null) => void;
}

let replies: Reply[];

beforeEach(() => {
  replies = [];
  claudeAttribution.clear();
  vi.stubGlobal('window', {
    electronAPI: makeElectronApiMock({
      'claude:getAttribution': vi.fn(
        (path?: string) =>
          new Promise((resolve) =>
            replies.push({ path, resolve: (data) => resolve({ success: true, data }) }),
          ),
      ),
    }),
  });
});

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('claudeAttribution', () => {
  it("switching project never shows the previous project's attribution", async () => {
    void claudeAttribution.ensure('/a');
    replies[0]!.resolve('a');
    await settled();
    void claudeAttribution.ensure('/b');
    replies[1]!.resolve(null);
    await settled();
    expect(claudeAttribution.get('/b').data).toBeNull();
  });

  it('a slower reply for the previous project does not land under the new one', async () => {
    void claudeAttribution.ensure('/a');
    void claudeAttribution.ensure('/b');
    replies[1]!.resolve('b');
    replies[0]!.resolve('a');
    await settled();
    expect(claudeAttribution.get('/b').data).toBe('b');
  });

  it('no project asks main for the user-level attribution', async () => {
    void claudeAttribution.ensure('');
    expect(replies[0]!.path).toBeUndefined();
  });
});
