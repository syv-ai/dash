import { z } from 'zod';
import { MAX_URL_LENGTH } from '@shared/links';
import { handle } from './handle';
import type { LinksPort } from './ports';

// Only an id crosses for the task: main reads its worktree from the DB, so the
// renderer never names the root a file link may open in (D167).
const openArgs = z.object({
  url: z.string(),
  taskId: z.string().optional(),
  // One past a link's length: the renderer cuts a longer text there, which main then asks about.
  text: z
    .string()
    .max(MAX_URL_LENGTH + 1)
    .optional(),
});
const confirmArgs = z.object({ ticket: z.string() });

export function registerLinksIpc(links: Pick<LinksPort, 'open' | 'confirm'>): void {
  handle('links:open', [openArgs], async (_event, args) => ({
    success: true,
    data: await links.open(args),
  }));
  handle('links:confirm', [confirmArgs], async (_event, args) => ({
    success: true,
    data: await links.confirm(args),
  }));
}
