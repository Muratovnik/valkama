import type { WorkItem } from '@/shared/api/planningModel.ts'
import { actorName } from '@/shared/lib/actor.ts'

type Step = WorkItem['checklist'][number]
type Checked = Pick<WorkItem, 'checklist' | 'verification'>

/**
 * What stands behind a condition, in the order the line over them counts it:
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

/** What the line counts: a condition skipped with a reason is the agent's word all the same. */
export type Counted = Exclude<Evidence, 'skip'>
const ORDER: readonly Counted[] = [
  'run',
  'word',
  'person',
  'failed',
  'stale',
  'unknown',
  'confirm',
  'open',
]
/** Said even at none: that no condition was checked by a run is the news. */
const ALWAYS = new Set<Counted>(['run', 'word'])

/** How many conditions stand on each, in the line's order. */
export function evidenceCounts(item: Checked): { kind: Counted; n: number }[] {
  const counts = new Map<Counted, number>()
  for (const step of item.checklist) {
    const found = evidenceOf(item, step)
    const kind = found === 'skip' ? 'word' : found
    counts.set(kind, (counts.get(kind) ?? 0) + 1)
  }
  return ORDER.flatMap((kind) => {
    const n = counts.get(kind) ?? 0
    return n || ALWAYS.has(kind) ? [{ kind, n }] : []
  })
}
