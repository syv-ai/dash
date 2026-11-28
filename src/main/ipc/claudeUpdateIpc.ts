import { handle } from './handle';
import { z } from 'zod';
import { parseArgs, errorResponse } from './validate';
import { claudeUpdateService } from '@main/services/claude/update';

/** A newer Claude Code than live task sessions run: read it, restart onto it. */
export function registerClaudeUpdateIpc(): void {
  handle('claudeUpdate:getState', () => ({
    success: true,
    data: claudeUpdateService.getState(),
  }));

  handle('claudeUpdate:restart', (_event, mode: unknown) => {
    try {
      claudeUpdateService.restart(
        parseArgs('claudeUpdate:restart', z.enum(['now', 'whenDone']), mode),
      );
      return { success: true };
    } catch (error) {
      return errorResponse(error);
    }
  });

  handle('claudeUpdate:cancel', () => {
    claudeUpdateService.cancel();
    return { success: true };
  });
}
