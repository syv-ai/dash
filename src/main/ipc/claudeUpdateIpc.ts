import { handle } from './handle';
import { z } from 'zod';
import { claudeUpdateService } from '@main/services/claude/update';

/** A newer Claude Code than live task sessions run: read it, restart onto it. */
export function registerClaudeUpdateIpc(): void {
  handle('claudeUpdate:getState', () => ({
    success: true,
    data: claudeUpdateService.getState(),
  }));

  handle('claudeUpdate:restart', [z.enum(['now', 'whenDone'])], (_event, mode) => {
    claudeUpdateService.restart(mode);
    return { success: true };
  });

  handle('claudeUpdate:cancel', () => {
    claudeUpdateService.cancel();
    return { success: true };
  });
}
