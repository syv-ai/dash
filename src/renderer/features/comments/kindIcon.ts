import { Bot, MessageSquare, type LucideIcon } from 'lucide-react';
import type { DiffCommentKind } from '@shared/diffComments';

/** How a note (for the agent) and a comment (for the PR's author) are told apart wherever they are listed. */
export const KIND_ICON: Record<DiffCommentKind, LucideIcon> = { note: Bot, comment: MessageSquare };
