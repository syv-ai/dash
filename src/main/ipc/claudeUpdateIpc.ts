import { handle } from './handle';
import { z } from 'zod';
import { claudeUpdateService } from '@main/services/claude/update';

/** A newer Claude Code than live task sessions run: restart onto it (its state is `events:snapshot`). */
export function registerClaudeUpdateIpc(): void {
  handle('claudeUpdate:restart', [z.enum(['now', 'whenDone'])], (_event, mode) => {
    claudeUpdateService.restart(mode);
    return { success: true };
  });

  handle('claudeUpdate:cancel', () => {
    claudeUpdateService.cancel();
    return { success: true };
  });
}
