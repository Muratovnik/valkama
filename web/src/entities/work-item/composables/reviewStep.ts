import { shallowRef } from 'vue'

import type { PlanningTarget } from '@/shared/api/planningTarget.ts'

/** One navigation from a condition in review to its checkbox on the scoped card. */
export const reviewStep = shallowRef<{ id: string; target: PlanningTarget } | null>(null)
