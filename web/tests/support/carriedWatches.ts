/** Watches this server sets none of, as it sends them (`card-watches-carried.json`). */
import type { WorkItem } from '@/shared/api/planningModel.ts'

export type Watch = NonNullable<WorkItem['watches']>[number]

const COMMAND = 'python.exe checks/release/check.py --tag 3.3.0'
const SET: Omit<Watch, 'watch_id' | 'on' | 'condition' | 'condition_message'> = {
  action: 'wake',
  wakes: 'all',
  by: { session_id: '0f1e2d3c-4b5a-4968-8778-000000000001', agent_id: null },
  since: '2026-12-09T12:00:00Z',
  expires_at: '2026-12-16T12:00:00Z',
  state: 'waiting',
}

/** One whose script erred three times in a row, the last time with exit code 2. */
export const BROKEN: Watch = {
  ...SET,
  watch_id: '00000000-0000-4000-8000-000000000091',
  on: 'script',
  condition: `when \`${COMMAND}\` exits 0, run every 10 min`,
  condition_message: { key: 'script', values: { command: COMMAND, every: 10 } },
  state: 'expired',
  ended_at: '2026-12-10T12:00:00Z',
  outcome: 'the script broke 3 times in a row: it exited 2',
  outcome_message: { key: 'script_broken', values: { failure: 'exit', code: 2, errors: 3 } },
}

/** One that waits on a condition, and does a thing, this version knows neither of. */
export const UNKNOWN: Watch = {
  ...SET,
  watch_id: '00000000-0000-4000-8000-000000000092',
  on: 'tide',
  condition: 'a condition this version of Valkama does not know: tide',
  condition_message: { key: 'unknown', values: { kind: 'tide' } },
  action: 'start',
}
