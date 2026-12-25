/**
 * Where a work item stands. An item stands in a state of its workflow, except an accepted open
 * goal or stage, which stands in none and derives one from the work under it
 * (`container_state`). A task at work that nobody works on stands waiting (`work`), in place of a
 * state that would name it as under way. This is the one reading of the three; the words for it
 * are `useStandingName`'s.
 */
import type { ContainerState } from '@/shared/api/planningModel.ts'
import { nobodyWorks } from '@/shared/api/taskWorkModel.ts'
import type { TaskWork } from '@/shared/api/taskWorkModel.ts'
import type { NamedState } from '@/shared/lib/stateNames.ts'

/** Where an item stands: a state, or what an accepted open goal or stage derives instead. */
export interface StandingItem {
  state: NamedState | null
  container_state?: ContainerState | null
  /** Whether anybody works on it, where the read says so. */
  work?: TaskWork | null
}

/**
 * Where an item stands, as a key of the work-item-state presentation (`uiSystem`): its state's
 * category, or `waiting` where it is at work and nobody works on it, or, for an accepted open goal
 * or stage, which stands in no state, the state it derives from the work under it. A record that says neither reads as not started, where the
 * derivation itself begins. Every surface that draws a standing — its tone, its words, its
 * mark and the value a facet reads — takes it from here, so they cannot come to disagree.
 */
export const standingOf = (item: StandingItem): string =>
  nobodyWorks(item) ? 'waiting' : (item.state?.category ?? item.container_state ?? 'not_started')
