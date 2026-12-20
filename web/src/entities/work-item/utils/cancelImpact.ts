import type { CancelList } from '@/shared/api/inputRequestAction.ts'

/** One outside card can wait on several cancelled cards, or on one in two ways. */
export function dependentCount(list: CancelList): number {
  return new Set(list.dependents.map((row) => row.reference)).size
}
