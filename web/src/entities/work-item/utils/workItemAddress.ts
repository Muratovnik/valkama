import { planningTargetRoute } from '@/shared/api/planningTarget.ts'
import type { PlanningTarget } from '@/shared/api/planningTarget.ts'
import { serializePlatformRoute, workItemLinkAddress } from '@/shared/api/platformRoute.ts'

/** A short link finds the primary store first. An attached card must name its store. */
export function workItemAddress(
  origin: string,
  reference: string,
  target?: PlanningTarget | null,
): string {
  if (!target || target.writable) return workItemLinkAddress(origin, reference)
  const path = serializePlatformRoute(planningTargetRoute(target))
  return origin ? new URL(path, origin).href : path
}
