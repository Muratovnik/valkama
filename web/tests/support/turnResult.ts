/** The end of a turn as the server answers it, made up; a spec names only what it looks at. */
import type { TurnResult } from '@/shared/api/turnResultApi.ts'

export const turnResult = (event_id: number, more: Partial<TurnResult> = {}): TurnResult => ({
  event_id,
  session: `session-${event_id}`,
  client: 'claude',
  at: '2026-10-24T09:00:00Z',
  reference: null,
  task: null,
  more_tasks: 0,
  title: null,
  folder: 'sample',
  message: null,
  ...more,
})
