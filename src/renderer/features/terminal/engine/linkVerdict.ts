import { classifyLink, linkPlatform, type LinkVerdict } from '@shared/links';
import { ipc } from '@renderer/platform';
import { useSettings } from '@renderer/state/settings';

/**
 * What a link the terminal shows would do, as a hint for what to underline and
 * what to ask; main's opener classifies it again on the click (D167). No roots:
 * a file link in the task or outside it is a link either way.
 */
export function terminalLinkVerdict(url: string): LinkVerdict {
  return classifyLink(url, {
    platform: linkPlatform(ipc().getPlatform()),
    settings: useSettings.getState().links,
    roots: [],
  });
}
