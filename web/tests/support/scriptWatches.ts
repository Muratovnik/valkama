/** Watches that wait on a script, as the server sends them (`card-watch-scripts.json`). */
import type { WorkItem } from '@/shared/api/planningModel.ts'

export type Watch = NonNullable<WorkItem['watches']>[number]
type Run = NonNullable<Watch['run']>

const COMMAND = 'python.exe checks/release/check.py --tag 3.3.0'
const RAN: Run = {
  hash: 'a'.repeat(64),
  state: 'approved',
  request_id: '00000000-0000-4000-8000-000000000090',
  every_minutes: 10,
  ran_at: '2026-12-10T12:00:00Z',
  result: { code: 1, failure: null },
  untrusted_output: null,
  errors: 0,
  runner_passed_at: '2026-12-10T12:00:00Z',
  runner_stopped: false,
}
/** An approved script that ran and exited 1, but for what is given. */
export const scripted = (run: Partial<Run>, rest: Partial<Watch> = {}): Watch => ({
  watch_id: '00000000-0000-4000-8000-000000000091',
  on: 'script',
  condition: `when \`${COMMAND}\` exits 0, run every 10 min`,
  condition_message: { key: 'script', values: { command: COMMAND, every: 10 } },
  action: 'wake',
  wakes: 'all',
  by: { session_id: '0f1e2d3c-4b5a-4968-8778-000000000001', agent_id: null },
  since: '2026-12-09T12:00:00Z',
  expires_at: '2026-12-16T12:00:00Z',
  state: 'waiting',
  run: { ...RAN, ...run },
  ...rest,
})

/** One whose script erred three times in a row, the last time with exit code 2. */
export const broken = (untrusted_output: string, watch_id: string): Watch =>
  scripted(
    { result: { code: 2, failure: null }, untrusted_output, errors: 3 },
    {
      watch_id,
      state: 'expired',
      ended_at: '2026-12-10T12:00:00Z',
      outcome: 'the script broke 3 times in a row: it exited 2',
      outcome_message: { key: 'script_broken', values: { failure: 'exit', code: 2, errors: 3 } },
    },
  )
