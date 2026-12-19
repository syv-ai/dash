import { claudeUpdateContract } from '@shared/ipc/contracts';
import { implement } from './implement';
import { claudeUpdateService } from '@main/services/claude/update';

export function registerClaudeUpdateIpc(): void {
  implement(claudeUpdateContract, {
    'claudeUpdate:restart': (_event, mode) => claudeUpdateService.restart(mode),
    'claudeUpdate:cancel': () => claudeUpdateService.cancel(),
  });
}
