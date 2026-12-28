import { checkShape } from '@main/claudeContract/check';
import { claudeVersionFor } from '@main/claudeContract/claudeVersions';
import { reportFindings } from '@main/claudeContract/driftReporter';
import { livePostSchema } from '@main/claudeContract/screenReader';
import type { ModPosts } from '@main/services/claude';
import { liveConversations } from './LiveConversations';
import { isLiveModToken } from './liveModToken';

/** What the mod posts to the hook server: whose it is, and what becomes of it. */
export const livePosts: ModPosts = {
  isFrom: isLiveModToken,
  take(taskId, payload) {
    const post = livePostSchema.safeParse(payload);
    if (post.success) return liveConversations.take(taskId, post.data);
    reportFindings('mod', checkShape(livePostSchema, payload), claudeVersionFor(taskId));
    return null;
  },
};
