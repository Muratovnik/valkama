import type { WorkItem } from '@/shared/api/planningModel.ts'
import { actorName } from '@/shared/lib/actor.ts'

type Step = WorkItem['checklist'][number]
type Checked = Pick<WorkItem, 'checklist' | 'verification'>

/**
 * What stands behind a condition:
 *
 * - `run`: a recorded check passed on the work as it is now;
 * - `word`: the agent ticked it and attached no check, or `skip`, said why there is none;
 * - `person`: the person ticked it themselves;
 * - `failed`, `stale`, `unknown`: its check did not pass, was made before the last change, or
 *   ended nobody knows how;
 * - `confirm`: a holder whose claim lapsed ticked it, so the tick waits for another;
 * - `open`: it is not done.
 */
export type Evidence =
  'confirm' | 'failed' | 'open' | 'person' | 'run' | 'skip' | 'stale' | 'unknown' | 'word'

/** Who the service writes down where the person ticked a condition in the interface. */
const PERSON = 'user'

export function evidenceOf(item: Checked, step: Step): Evidence {
  if (!step.done) return 'open'
  if (step.by_previous_holder) return 'confirm'
  const proof = item.verification?.conditions[step.id]
  if (proof) {
    if (proof.state === 'current') return 'run'
    return proof.state === 'skipped' ? 'skip' : proof.state
  }
  return actorName(step.done_by) === PERSON ? 'person' : 'word'
}

/** How many of the ticked conditions a run checked as the work is now, of how many are ticked. */
export function checkedByRun(item: Checked): { n: number; total: number } {
  const ticked = item.checklist.filter((step) => step.done)
  return {
    n: ticked.filter((step) => evidenceOf(item, step) === 'run').length,
    total: ticked.length,
  }
}
