/**
 * A space whose «In progress» holds more than is worked on, as a coordinator leaves it: a few
 * tasks an agent is at work on and dozens that wait, each for a reason of its own. The records
 * are made up; the shares of the reasons are those of a board where merging lags behind.
 */
import { brief } from './columnFoldFixture.ts'
import { identity } from './planningFixtures.ts'

type Waits = 'blocked' | 'idle' | 'merged' | 'not_started' | 'question' | 'unmerged'

/** The session that answers for every task of the space. */
const HOLDER = `claude agent 0f1e2d3c4b5a6978 (session ${identity(800)})`
const held = { claim_ref: HOLDER, claim_state: 'live', withheld: ['not_ready', 'held'] }

const TITLES = [
  'Keep the export readable when a column is renamed',
  'Say which account a report was built for',
  'Open the archive at the day the reader left it',
  'Retry an upload that stopped halfway',
  'Show the price before the plan is changed',
  'Let a shared link outlive the session it was made in',
]
const titleOf = (number: number) => TITLES[number % TITLES.length] ?? TITLES[0]

const HOUR = 3_600_000
const ago = (hours: number) => `${new Date(Date.now() - hours * HOUR).toISOString().slice(0, 19)}Z`

/** A task an agent is at work on, as the server says it. */
export const working = (number: number, extra: object = {}) =>
  brief(number, titleOf(number), 'dev', {
    ...held,
    timing: { state_since: ago(5), last_activity_at: ago(0.1) },
    work: { working: true, last_work_at: ago(0.1), taken_at: ago(5), waits: null },
    ...extra,
  })

/** A task taken and waiting; `hours` since anybody worked on it. */
export const waiting = (number: number, waits: Waits, hours = 3, extra: object = {}) =>
  brief(number, titleOf(number), 'dev', {
    ...held,
    timing: { state_since: ago(hours + 2), last_activity_at: ago(hours) },
    work: {
      working: false,
      last_work_at: waits === 'not_started' ? null : ago(hours),
      taken_at: ago(hours + 2),
      waits,
      ...(waits === 'unmerged' ? { commits: 1 + (number % 5) } : {}),
    },
    ...(waits === 'blocked' ? { waits_for: ['MAIN-702', 'MAIN-801'] } : {}),
    ...extra,
  })

/** How many of the tasks that wait give each reason, in the order the queue lists them here. */
const SHARES: readonly (readonly [Waits, number])[] = [
  ['unmerged', 16],
  ['question', 2],
  ['merged', 22],
  ['blocked', 3],
  ['not_started', 4],
  ['idle', 2],
]

const waits = SHARES.flatMap(([reason, count]) => Array.from({ length: count }, () => reason))

/** Fifty-one tasks taken: two at work, forty-nine that wait. */
export const takenWork = [
  working(701),
  working(702),
  ...waits.map((reason, at) => waiting(703 + at, reason, 1 + (at % 20))),
]

/** What stands in the other columns, so the board reads as a board. */
export const otherWork = [
  brief(751, 'Name the file an import refused', 'ready', { workable: true, withheld: [] }),
  brief(752, 'Keep the filter when the period changes', 'ready', { workable: true, withheld: [] }),
  brief(753, 'Draw the empty week as a week', 'review', {}),
]

/** What the server says of the sessions behind the tasks at work. */
export const liveWork = {
  [identity(701)]: { state: 'working' },
  [identity(702)]: { state: 'working' },
}

/** The same records as a server of before answered them, which said nothing of the work. */
export const withoutWork = <Item extends object>(items: readonly Item[]) =>
  items.map((item) => Object.fromEntries(Object.entries(item).filter(([key]) => key !== 'work')))
