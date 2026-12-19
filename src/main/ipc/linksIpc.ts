import { linksContract } from '@shared/ipc/contracts';
import { implement } from './implement';
import type { LinksPort } from './ports';

export function registerLinksIpc(links: Pick<LinksPort, 'open' | 'confirm'>): void {
  implement(linksContract, {
    'links:open': (_event, args) => links.open(args),
    'links:confirm': (_event, args) => links.confirm(args),
  });
}
