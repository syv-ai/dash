import { claudeUpdateService } from './ClaudeUpdateService';

export { claudeUpdateService } from './ClaudeUpdateService';

/** Stop the install checks and the session listeners (quit). */
export function disposeClaudeUpdate(): void {
  claudeUpdateService.stop();
}
