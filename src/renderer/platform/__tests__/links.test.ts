import { afterEach, describe, expect, it, vi } from 'vitest';
import { openLink, setLinkHandler } from '../links';

const releases: Array<() => void> = [];
afterEach(() => {
  releases.splice(0).forEach((release) => release());
  vi.restoreAllMocks();
});

describe('the openLink port', () => {
  it('hands a link to the handler set, with the text it showed', async () => {
    const handler = vi.fn(async (_url: string, _options?: { text?: string }) => {});
    releases.push(setLinkHandler(handler));
    await openLink('slack://x', { text: 'docs' });
    expect(handler).toHaveBeenCalledWith('slack://x', { text: 'docs' });
  });

  it('warns about a link opened before a handler is set', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await openLink('slack://x');
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("an old handler's release leaves the newer handler in place", async () => {
    const older = vi.fn(async () => {});
    const newer = vi.fn(async () => {});
    const releaseOlder = setLinkHandler(older);
    releases.push(setLinkHandler(newer));
    releaseOlder();
    await openLink('slack://x');
    expect(newer).toHaveBeenCalledTimes(1);
    expect(older).not.toHaveBeenCalled();
  });
});
