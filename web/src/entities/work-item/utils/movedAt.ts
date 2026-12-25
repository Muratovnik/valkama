import type { WorkItemBrief } from '@/shared/api/planningModel.ts'

/**
 * When something last happened on an item, or on the work under a goal: the moment its card and
 * its tile count from. `updated_at` is the last edit of the record itself, which a comment, a
 * commit or a session at work leaves as it was, so a list dated by it called work of an hour ago
 * three weeks old. A server that sends no timing leaves that edit as all there is to say.
 */
export const movedAt = ({ timing, updated_at }: Pick<WorkItemBrief, 'timing' | 'updated_at'>) =>
  timing?.last_activity_at ?? updated_at
