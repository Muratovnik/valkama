/**
 * Whether a task at work is worked on, in one reading for every surface: the server's (`work`,
 * `server/planning/task_work.py`). A claim says who answers for a task, and one session may
 * answer for thirty, so a surface that read work from the claim or from the state named dozens
 * of tasks as under way that nobody was on. An answer without `work` says nothing of it, and
 * the task then stands as its state says.
 */
import type { WorkItemBrief } from '@/shared/api/planningModel.ts'
import { nobodyWorks } from '@/shared/api/taskWorkModel.ts'
import type { TaskWait } from '@/shared/api/taskWorkModel.ts'

/** The part of an item the rule reads. */
type WorkSubject = Partial<Pick<WorkItemBrief, 'work'>>

/** What a task nobody works on waits for; null for one worked on, and for one not at work. */
export function waitOf(item: WorkSubject): TaskWait | null {
  return nobodyWorks(item) ? (item.work?.waits ?? 'idle') : null
}

/** The blocker an item names apart: none where why it waits names its blockers already. */
export function blockerApart(item: WorkSubject, waitingOn: string | null): string | null {
  return waitOf(item) === 'blocked' ? null : waitingOn
}

/** The items somebody works on, or that nothing says otherwise of, and those that wait. */
export function splitWork<Item extends WorkSubject>(items: readonly Item[]) {
  const working: Item[] = []
  const waiting: Item[] = []
  for (const item of items) (waitOf(item) ? waiting : working).push(item)
  return { working, waiting }
}
