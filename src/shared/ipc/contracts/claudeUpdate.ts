import { z } from 'zod';
import type { ClaudeUpdateMode } from '../../claudeUpdate';
import { invoke, type DomainContract } from './define';

const modeSchema = z.enum(['now', 'whenDone']) satisfies z.ZodType<ClaudeUpdateMode>;

/** A newer Claude Code than live task sessions run: restart them onto it (its state is `events:snapshot`). */
export const claudeUpdateContract = {
  'claudeUpdate:restart': invoke([modeSchema]),
  'claudeUpdate:cancel': invoke([]),
} satisfies DomainContract<'claudeUpdate'>;
