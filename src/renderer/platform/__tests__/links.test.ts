import { afterEach, describe, expect, it, vi } from 'vitest';
import { openLink, setLinkHandler } from '../links';

const releases: Array<() => void> = [];
afterEach(() => {
  releases.splice(0).forEach((release) => release());
  vi.restoreAllMocks();
});

describe('the openLink port', () => {
  it('hands a link to the handler set', async () => {
    const handler = vi.fn(async () => {});
    releases.push(setLinkHandler(handler));
    await openLink('slack://x');
    expect(handler).toHaveBeenCalledWith('slack://x');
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
