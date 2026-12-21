import { trimEnd } from '@shared/trimChars';
import { parseForgeRepo } from '@shared/urls';

/** An http(s) remote as a web page: no userinfo (a token can sit there), no `.git`. */
function webPage(remote: string): string | null {
  if (!/^https?:\/\//i.test(remote)) return null;
  let url: URL;
  try {
    url = new URL(remote);
  } catch {
    return null;
  }
  const path = trimEnd(url.pathname, '/').replace(/\.git$/i, '');
  return `${url.protocol}//${url.host}${path}`;
}

/** The remote's repository page when Dash knows its forge (an scp-style
 *  remote is no URL), else the remote itself only when it is a web URL; and
 *  the name to show for it, which never carries the remote's userinfo. */
export function remoteLink(remote: string): { href: string | null; label: string } {
  const href = parseForgeRepo(remote)?.webUrl ?? webPage(remote);
  const label = (href ?? remote)
    .replace(/^https?:\/\//, '')
    .replace(/\.git$/, '')
    .replace(/^github\.com\//, '')
    .replace(/^dev\.azure\.com\//, '');
  return { href, label };
}
