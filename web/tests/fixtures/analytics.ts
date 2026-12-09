/**
 * What the Analytics read answers, built from stretches of work so that its figures add up the
 * way the contract says: the rows to the total, the days to the total, a day's groups to the
 * day. Every id, name and number is made up.
 *
 * `role` is a dimension the read is gaining; until the server answers by it, it is here.
 */
import { USAGE_DIMENSIONS } from '@/shared/api/analyticsApi.ts'
import type {
  Usage,
  UsageDimension,
  UsageGroupValue,
  UsageMeasures,
  UsageRow,
} from '@/shared/api/analyticsApi.ts'

import { asksContext, contextServed } from './contextSection.ts'
import type { ContextAnswer } from './contextSection.ts'

const COST_BASIS =
  'An estimate at public API list prices for each request. A subscription pays differently, so this is not a bill.'

/**
 * What one stretch spent: seconds, tokens processed anew, a price and the tokens without one.
 * The tokens anew are split as a read gives them — input, output with its reasoning inside it,
 * cache writes — beside cache reads ten times their size, which no figure counts: a sum that
 * took the cache reads in, or took one kind for all, would not add up to `tokens`.
 */
interface Spend {
  cost?: number | null
  /** Each kind's tokens as given, in place of the split of `tokens`: both cache writes, say. */
  kinds?: UsageMeasures['tokens']
  seconds?: number
  tokens?: number | null
  unpriced?: number
}

/** The kinds `tokens` anew are split into: half input, three tenths output, the rest cache writes. */
function split(tokens: number | null): UsageMeasures['tokens'] {
  if (tokens === null)
    return {
      input: null,
      cached_read: null,
      cache_write_5m: null,
      cache_write_1h: null,
      output: null,
      reasoning: null,
    }
  const input = Math.round(tokens / 2)
  const output = Math.round((tokens * 3) / 10)
  return {
    input,
    cached_read: tokens * 10,
    cache_write_5m: tokens - input - output,
    cache_write_1h: null,
    output,
    reasoning: Math.floor(output / 3),
  }
}

function measures({
  seconds = 0,
  tokens = null,
  cost = null,
  unpriced = 0,
  kinds,
}: Spend): UsageMeasures {
  return {
    agent_seconds: seconds,
    estimated_seconds: 0,
    quality: seconds > 0 ? 'observed' : null,
    tokens: kinds ?? split(tokens),
    estimated_api_cost_usd: cost,
    unpriced_tokens: unpriced,
  }
}

const plus = (left: number | null, right: number | null) =>
  left === null && right === null ? null : (left ?? 0) + (right ?? 0)

function add(left: UsageMeasures, right: UsageMeasures): UsageMeasures {
  const tokens = { ...left.tokens }
  for (const kind of Object.keys(tokens) as (keyof UsageMeasures['tokens'])[])
    tokens[kind] = plus(left.tokens[kind], right.tokens[kind])
  return {
    ...measures({
      seconds: left.agent_seconds + right.agent_seconds,
      cost: plus(left.estimated_api_cost_usd, right.estimated_api_cost_usd),
      unpriced: left.unpriced_tokens + right.unpriced_tokens,
    }),
    tokens,
  }
}

export const value = (id: string): UsageGroupValue => ({ id, unknown: false })

/**
 * An account of the `seat` dimension by its id, with what the contract says beside it: its
 * organization, its UUID or, for one known by it alone, the time of week its week resets, and
 * whether two accounts may run under it. `org/` is its organization's work on no known account.
 */
export function seatValue(
  id: string,
  options: { shared?: boolean; weeklyReset?: string | null } = {},
): UsageGroupValue {
  const slash = id.indexOf('/')
  const tail = id.slice(slash + 1)
  const weekly = tail.startsWith('weekly:') ? tail.slice('weekly:'.length) : null
  return {
    id,
    unknown: false,
    organization: id.slice(0, slash),
    account_uuid: tail === '' || weekly !== null ? null : tail,
    weekly_reset: weekly ?? options.weeklyReset ?? null,
    shared: options.shared ?? false,
  }
}
const unknownValue: UsageGroupValue = { id: null, unknown: true }

/** Work on no task: no id, and known to be on none. */
export const noTask: UsageGroupValue = { id: null, unknown: false, reference: null, title: null }
/** Work the store cannot place: no id, and unknown. */
export const unknownTask: UsageGroupValue = { ...noTask, unknown: true }

export const task = (number: number, title: string): UsageGroupValue => ({
  id: `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`,
  unknown: false,
  reference: `MAIN-${number}`,
  title,
})

/** One stretch of work: the day of the period it fell in, what it was by, what it spent. */
export interface Stretch {
  day: number
  group: Partial<Record<UsageDimension, UsageGroupValue>>
  spend: Spend
}

const keyOf = (group: Stretch['group']) => JSON.stringify(group)

/** The stretches by the dimensions asked, each a row: a stretch says only what was asked. */
function rowsOf(stretches: readonly Stretch[], dimensions: readonly UsageDimension[]): UsageRow[] {
  const rows = new Map<string, UsageRow>()
  for (const stretch of stretches) {
    const { spend } = stretch
    const group = Object.fromEntries(
      dimensions.map((dimension) => [dimension, stretch.group[dimension] ?? unknownValue]),
    )
    const key = keyOf(group)
    const held = rows.get(key)
    rows.set(key, { group, ...(held ? add(held, measures(spend)) : measures(spend)) })
  }
  return [...rows.values()].toSorted((left, right) => right.agent_seconds - left.agent_seconds)
}

function sumOf(stretches: readonly Stretch[]): UsageMeasures {
  let sum = measures({})
  for (const { spend } of stretches) sum = add(sum, measures(spend))
  return sum
}

function totalOf(stretches: readonly Stretch[]) {
  const total = sumOf(stretches)
  return { ...total, unpriced_models: total.unpriced_tokens ? ['model-unpriced'] : [] }
}

/** One stretch of work at its moment, for a stand-in that answers each query by what it asks. */
export interface TimedStretch {
  at: Date
  group: Stretch['group']
  spend: Spend
}

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
/** How long each step the read may be asked for is. */
const STEP: Record<Usage['period']['step'], number> = { minute: MINUTE, hour: HOUR, day: DAY }
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/u

/** A moment of the query: a date is the start of that day at the query's offset. */
function instant(text: string, offset: number) {
  const date = DATE.exec(text)
  if (!date) return Date.parse(text)
  const [, year = 1970, month = 1, day = 1] = date.map(Number)
  return Date.UTC(year, month - 1, day) - offset * 60_000
}

/** The dimensions whose «none» is work with no value there; elsewhere it is an unknown value. */
const NONE_IS_NO_VALUE: ReadonlySet<UsageDimension> = new Set(['work_item', 'launch_class'])

/** Every dimension a read may filter and group by. */
const READ_DIMENSIONS: readonly UsageDimension[] = USAGE_DIMENSIONS
const isReadDimension = (name: string): name is UsageDimension =>
  READ_DIMENSIONS.includes(name as UsageDimension)

/**
 * Whether every filter of the query admits a stretch, `none` as the contract reads it; but
 * `except`, which is not asked.
 */
function admits(query: URLSearchParams, group: Stretch['group'], except?: UsageDimension) {
  const none = new Set(query.get('none')?.split(',') ?? [])
  return READ_DIMENSIONS.every((dimension) => {
    if (dimension === except) return true
    const named = query.get(dimension)?.split(',') ?? []
    if (!named.length && !none.has(dimension)) return true
    const value = group[dimension] ?? unknownValue
    const isNone = NONE_IS_NO_VALUE.has(dimension)
      ? value.id === null && !value.unknown
      : dimension !== 'role' && value.unknown
    return (value.id !== null && named.includes(value.id)) || (none.has(dimension) && isNone)
  })
}

/**
 * The seats of the work a query's `seat` filter leaves out on no account, as the contract names
 * them: `<organization>/` of each account it admits — an organization, a slash and more — save one
 * it admits itself. Empty with no such filter.
 */
function looseSeats(query: URLSearchParams): Set<string> {
  const named = query.get('seat')?.split(',') ?? []
  const organizations = named.flatMap((id) => {
    const [organization = '', ...tail] = id.split('/')
    return organization && tail.join('/') ? [organization] : []
  })
  return new Set(organizations.map((one) => `${one}/`).filter((seat) => !named.includes(seat)))
}

/**
 * Where the read cuts a period into days: at its start, at every midnight of the asked offset
 * inside it and at its end. The days are fixed steps of 24 hours at that one offset, whatever
 * the browser's zone does in between: the read has no zone, only the offset it was asked at.
 * Asked by the hour or the minute, it cuts at every hour or minute instead.
 */
function dayEdges(from: number, to: number, offset: number, size = DAY) {
  const shift = offset * 60_000
  const edges = [from]
  for (let edge = (Math.floor((from + shift) / size) + 1) * size - shift; edge < to; edge += size)
    edges.push(edge)
  edges.push(to)
  return edges
}

/**
 * What a double of the server answers a usage read with: the context composition's read gets a
 * made-up store's answer (`contextServed`), so every double built on this one draws that section
 * and its tile; any other read gets `serveUsage`'s.
 */
export function answerUsage(
  stretches: readonly TimedStretch[],
  query: URLSearchParams,
  lastEventAt?: Date,
): Answer | ContextAnswer {
  const plain = serveUsage(stretches, query, lastEventAt)
  return asksContext(query) ? contextServed(plain) : plain
}

/**
 * What the read answers to `query` over `stretches`, from the query alone: only the work its
 * period, its filters and its project admit, by what it groups by, beside the period of the same
 * length before it when it compares. Its moments are written and its days cut at the query's
 * `utc_offset`. A query that asks for the wrong period, filter, scope or offset gets other figures
 * or other days. The newest record is the period's end unless `lastEventAt` names another.
 */
export function serveUsage(
  stretches: readonly TimedStretch[],
  query: URLSearchParams,
  lastEventAt?: Date,
): Answer {
  const offset = Number(query.get('utc_offset') ?? 0)
  const from = instant(query.get('from') ?? '', offset)
  const to = instant(query.get('to') ?? '', offset)
  const asked = query.get('step')
  const step = asked === 'hour' || asked === 'minute' ? asked : 'day'
  const edges = dayEdges(from, to, offset, STEP[step])
  const groupBy = (query.get('group_by')?.split(',') ?? []).filter(isReadDimension)
  const loose = looseSeats(query)
  const compare = query.get('compare') === 'true'
  /** The stretches of a span the filters admit, or that the seat filter leaves out (`unplaced`). */
  const within = (start: number, end: number, left = false) =>
    stretches
      .filter((one) => one.at.getTime() >= start && one.at.getTime() < end)
      .filter((one) =>
        left
          ? admits(query, one.group, 'seat') && loose.has(one.group.seat?.id ?? '')
          : admits(query, one.group),
      )
      .map((one) => ({
        day: edges.findLastIndex((edge) => edge <= one.at.getTime()),
        group: one.group,
        spend: one.spend,
      }))
  return answerOf({
    edges,
    offset,
    groupBy,
    stretches: within(from, to),
    before: compare ? within(from - (to - from), from) : null,
    unplaced: loose.size
      ? {
          now: within(from, to, true),
          before: compare ? within(from - (to - from), from, true) : null,
        }
      : null,
    step,
    lastEventAt,
  })
}

const pad = (value: number) => String(value).padStart(2, '0')

/**
 * A moment as the read writes it, at the offset the period was asked at:
 * `2030-03-04T00:00:00+03:00`. The browser's own offset at that moment by default.
 */
export function momentAt(moment: Date | number, offset = -new Date(moment).getTimezoneOffset()) {
  const wall = new Date(new Date(moment).getTime() + offset * 60_000).toISOString().slice(0, 19)
  const size = Math.abs(offset)
  return `${wall}${offset < 0 ? '-' : '+'}${pad(Math.floor(size / 60))}:${pad(size % 60)}`
}

type Answer = { interface_version: 'valkama-analytics-api'; usage: Usage }

/**
 * What a read narrowed to accounts leaves out on no account (`Usage['unplaced']`): its stretches
 * in the period and in the period before, which has none when it was not read.
 */
export interface LeftOut {
  before: readonly Stretch[] | null
  now: readonly Stretch[]
}

/**
 * The answer for the days between `edges`, each moment written at `offset`, broken down by
 * `groupBy` and beside `before`, the period of the same length right before, when given, with
 * what a read narrowed to accounts left out on no account (`unplaced`) beside each.
 */
function answerOf(options: {
  edges: readonly number[]
  groupBy: UsageDimension[]
  offset: number
  stretches: readonly Stretch[]
  before?: readonly Stretch[] | null
  lastEventAt?: Date
  step?: Usage['period']['step']
  unplaced?: LeftOut | null
}): Answer {
  const { edges, offset, groupBy, stretches, before, lastEventAt, step = 'day' } = options
  const left = (part: readonly Stretch[] | null | undefined) =>
    options.unplaced && part ? { total: totalOf(part), rows: rowsOf(part, groupBy) } : null
  const at = (moment: number) => momentAt(moment, offset)
  const first = edges[0] ?? 0
  const end = edges.at(-1) ?? first
  const series = edges.slice(1).map((next, index) => {
    const own = stretches.filter((stretch) => stretch.day === index)
    return {
      start: at(edges[index] ?? first),
      end: at(next),
      ...sumOf(own),
      // A step by the groups of the rows: by the pair where the read groups by two.
      groups: groupBy.length ? rowsOf(own, groupBy) : [],
    }
  })
  return {
    interface_version: 'valkama-analytics-api',
    usage: {
      period: { from: at(first), to: at(end), step, utc_offset: offset },
      group_by: groupBy,
      cost_basis: COST_BASIS,
      last_event_at: at(lastEventAt?.getTime() ?? end),
      total: totalOf(stretches),
      rows: rowsOf(stretches, groupBy),
      series,
      unplaced: left(options.unplaced?.now),
      comparison: before
        ? {
            period: { from: at(2 * first - end), to: at(first) },
            total: totalOf(before),
            rows: rowsOf(before, groupBy),
            unplaced: left(options.unplaced?.before),
          }
        : null,
    },
  }
}

/**
 * The answer for `days` days from `first`, the last one ending at `end` (now, for a period still
 * running), broken down by `groupBy` and beside `before` when given, with what a read narrowed to
 * accounts left out on no account when `unplaced` is given. The days are steps of 24 hours at
 * `offset`, the browser's own offset at `first` unless the test names another.
 */
export function usageAnswer(options: {
  days: number
  first: Date
  groupBy: UsageDimension[]
  stretches: readonly Stretch[]
  before?: readonly Stretch[] | null
  end?: Date
  offset?: number
  unplaced?: LeftOut | null
}): Answer {
  const { first, days } = options
  const edges = Array.from({ length: days + 1 }, (_, index) => first.getTime() + index * DAY)
  if (options.end) edges[days] = options.end.getTime()
  return answerOf({ ...options, edges, offset: options.offset ?? -first.getTimezoneOffset() })
}

/**
 * An answer that holds only what the page's figures read: the period's total, the period
 * before's when given, with its days, and no rows and no steps. A test of the figures alone
 * mounts them with it; one of their steps builds a period with `usageAnswer`.
 */
export function figuresAnswer(total: Spend, before?: { from: string; spent: Spend; to: string }) {
  const whole = (spend: Spend) => totalOf([{ day: 0, group: {}, spend }])
  const usage: Usage = {
    period: {
      from: '2026-11-09T00:00:00+00:00',
      to: '2026-11-16T00:00:00+00:00',
      step: 'day',
      utc_offset: 0,
    },
    group_by: [],
    cost_basis: COST_BASIS,
    last_event_at: null,
    total: whole(total),
    rows: [],
    series: [],
    unplaced: null,
    comparison: before
      ? {
          period: { from: before.from, to: before.to },
          total: whole(before.spent),
          rows: [],
          unplaced: null,
        }
      : null,
  }
  return usage
}
