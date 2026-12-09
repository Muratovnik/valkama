/**
 * The Analytics sweep's misses, and their summary by class and owner: one group per class, rule
 * and owning component, with its count by width, by period, by section and by measure, so a fix
 * can take a whole group rather than the one spot a remark named.
 */

import { localDay } from '../../src/shared/lib/periodDays.ts'

interface DaysSpanned {
  crossedMidnight: boolean
  finishedOn: string
  startedOn: string
}

/** The dates a measurement spans in the same local calendar as the browser. */
export function daysSpanned(start: Date, finish: Date): DaysSpanned {
  const startedOn = localDay(start)
  const finishedOn = localDay(finish)
  return { startedOn, finishedOn, crossedMidnight: startedOn !== finishedOn }
}

/** The state of the page a miss was found in. */
export interface StateName {
  /** The measure the view was opened with; empty for the one the page opens on. */
  measure: string
  panel: boolean
  period: string
  section: string
  /** `opening` for the views a section opens on, else `<chart>:<view>` or the panel's opener. */
  view: string
  width: number
  /** Recorded for measurements of the moving `today` period. */
  days?: DaysSpanned
}

/** One miss of one class in one state. */
export interface Miss {
  class: 'forbidden' | 'overflow' | 'reach'
  detail: Record<string, unknown>
  owner: string
  path: string
  /** The rule that missed: a reach or overflow rule, or the forbidden text. */
  rule: string
  state: StateName
}

/** A group of misses one fix could take. */
export interface Group {
  byMeasure: Record<string, number>
  byPeriod: Record<string, number>
  bySection: Record<string, number>
  byWidth: Record<string, number>
  class: Miss['class']
  count: number
  /** A few of its misses, to find the group's members on the page. */
  examples: { path: string; state: string }[]
  owner: string
  /** The distinct places it was found, by selector path. */
  paths: number
  rule: string
}

const tally = (counts: Record<string, number>, key: string | number) => {
  counts[String(key)] = (counts[String(key)] ?? 0) + 1
}

const stateText = (state: StateName) =>
  [state.width, state.section, state.period, state.measure, state.view].filter(Boolean).join(' ') +
  (state.panel ? ' (panel)' : '')

/** The misses grouped by class, rule and owner, the largest group first, and the totals by class. */
export function summarize(misses: readonly Miss[]) {
  const groups = new Map<string, Group & { seen: Set<string> }>()
  const byClass: Record<string, number> = {}
  for (const miss of misses) {
    tally(byClass, miss.class)
    const key = `${miss.class}|${miss.rule}|${miss.owner}`
    const group = groups.get(key) ?? {
      class: miss.class,
      rule: miss.rule,
      owner: miss.owner || '(no component named)',
      count: 0,
      paths: 0,
      byWidth: {},
      byPeriod: {},
      byMeasure: {},
      bySection: {},
      examples: [],
      seen: new Set<string>(),
    }
    group.count += 1
    tally(group.byWidth, miss.state.width)
    tally(group.byPeriod, miss.state.period)
    tally(group.bySection, miss.state.section)
    tally(group.byMeasure, miss.state.measure || 'opening')
    if (!group.seen.has(miss.path)) {
      group.seen.add(miss.path)
      group.paths += 1
      if (group.examples.length < 3)
        group.examples.push({ path: miss.path, state: stateText(miss.state) })
    }
    groups.set(key, group)
  }
  return {
    total: misses.length,
    byClass,
    groups: [...groups.values()]
      .map(({ seen: _seen, ...group }) => group)
      .sort((a, b) => b.count - a.count || a.class.localeCompare(b.class)),
  }
}

/** The quota's windows at one moment, as the server answered: how many were fresh, how many silent. */
export interface QuotaReading {
  /** The server's own moment of the answer, UTC. */
  at: string
  fresh: number
  silent: number
  width: number
}

/**
 * Which state the quota was in while each width was walked, so two runs are compared in the same
 * one: `fresh` where a window was fresh at every reading of that width, `stale` where none was at
 * any, and `turned` where it changed meanwhile, as every window of a store copy falls silent a
 * quarter of an hour after the copy was taken. Each width with its first and last reading, in
 * the order of the widths.
 */
export function quotaByWidth(readings: readonly QuotaReading[]) {
  const widths = [...new Set(readings.map(({ width }) => width))]
  return widths.map((width) => {
    const read = readings
      .filter((one) => one.width === width)
      .toSorted((a, b) => Date.parse(a.at) - Date.parse(b.at))
    const fresh = read.map((one) => one.fresh)
    let state = fresh.some(Boolean) ? 'turned' : 'stale'
    if (fresh.every(Boolean)) state = 'fresh'
    return {
      width,
      state,
      from: read[0]?.at ?? null,
      to: read.at(-1)?.at ?? null,
      fresh,
      silent: read.map((one) => one.silent),
    }
  })
}
