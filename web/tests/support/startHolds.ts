import type { StartHold } from '@/shared/api/inputRequestModel.ts'

import { requestEntry } from './inputRequests.ts'

/** The `n`th goal that waits for the owner's word, held at noon of December `n`: TASK-101 on. */
export function startHold(n: number, more: Partial<StartHold> = {}): StartHold {
  const at = String(n).padStart(2, '0')
  return {
    target: { ...requestEntry().target, reference: `TASK-${100 + n}` },
    request_id: `44444444-4444-4444-8444-0000000000${at}`,
    title: `Held work ${n}`,
    kind: 'goal',
    open_tasks: n,
    since: `2026-12-${at}T12:00:00.000Z`,
    waits_on: null,
    ...more,
  }
}
