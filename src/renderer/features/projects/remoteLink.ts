import { parseForgeRepo } from '@shared/urls';

/** The remote's repository page when Dash knows its forge (an scp-style
 *  remote is no URL), else the remote itself only when it is a web URL; and
 *  the name to show for it. */
export function remoteLink(remote: string): { href: string | null; label: string } {
  const href = parseForgeRepo(remote)?.webUrl ?? (/^https?:\/\//i.test(remote) ? remote : null);
  const label = (href ?? remote)
    .replace(/^https?:\/\//, '')
    .replace(/\.git$/, '')
    .replace(/^github\.com\//, '')
    .replace(/^dev\.azure\.com\//, '');
  return { href, label };
}
