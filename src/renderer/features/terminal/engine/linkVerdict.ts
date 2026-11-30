import { classifyLink, type LinkContext, type LinkVerdict } from '@shared/links';
import { ipc } from '@renderer/platform';
import { useSettings } from '@renderer/state/settings';

const hostPlatform = (): LinkContext['platform'] => {
  const p = ipc().getPlatform();
  return p === 'darwin' || p === 'win32' ? p : 'linux';
};

/**
 * What a link the terminal shows would do, as a hint for what to underline and
 * what to ask; main's opener classifies it again on the click (D167). No roots:
 * a file link in the task or outside it is a link either way.
 */
export function terminalLinkVerdict(url: string): LinkVerdict {
  return classifyLink(url, {
    platform: hostPlatform(),
    settings: useSettings.getState().links,
    roots: [],
  });
}
