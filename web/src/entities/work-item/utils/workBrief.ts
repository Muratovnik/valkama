import { workItemAddress } from '@/entities/work-item/utils/workItemAddress.ts'

import type { WorkItem } from '@/shared/api/planningModel.ts'
import type { PlanningTarget } from '@/shared/api/planningTarget.ts'

type BriefWords = (key: string, values?: Record<string, unknown>) => string

/** Only a selected report still at the head of the discussion and activity supplies an instruction. */
function currentNext(item: WorkItem): string | null {
  const report = item.comments.find((entry) => entry.id === item.summary_comment_id)
  if (
    !item.open ||
    report?.kind !== 'report' ||
    !report.at ||
    !item.summary?.next.trim() ||
    report.report.next !== item.summary.next ||
    item.comments.some((entry) => entry.id > report.id)
  )
    return null
  const last = item.events.at(-1)
  return last?.action !== 'summarized' || Date.parse(item.updated_at) > Date.parse(report.at)
    ? null
    : item.summary.next.trim()
}

/** Build only from the public assignment fields selected for this preview; never insert a discussion body. */
export function workBrief(
  item: WorkItem,
  origin: string,
  t: BriefWords,
  target?: PlanningTarget,
): string {
  const lines = [
    `${item.reference} · ${item.title}`,
    workItemAddress(origin, item.reference, target),
    '',
    t('workBrief.conditions'),
  ]
  const conditions = item.checklist.filter((step) => !step.done)
  for (const step of conditions.slice(0, 8)) lines.push(`- ${step.text}`)
  if (conditions.length > 8) lines.push(t('workBrief.more', { count: conditions.length - 8 }))
  if (!conditions.length) lines.push(t('workBrief.none'))
  const next = currentNext(item)
  lines.push('', next ? t('workBrief.next', { next }) : t('workBrief.check'))
  return lines.join('\n')
}
