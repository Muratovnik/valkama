/**
 * A price of the owner's own as its form holds it: every field as typed, and what is wrong with
 * each. The rules are the server's (`own_prices.py`), which has the last word; here they are
 * said before anything is sent. A day is the reader's: a price runs from the midnight its first
 * day starts at to the midnight its last day ends at.
 */

import type { OwnPrice, OwnPriceWrite, TokenPrices } from '@/shared/api/pricesApi.ts'
import { dayFrom, dayOf, localDay, shiftDays } from '@/shared/lib/periodDays.ts'

/** In the order the table has them, then the two a price may be left out for. */
export const RATE_KINDS = [
  'input',
  'cached_read',
  'output',
  'cache_write_5m',
  'cache_write_1h',
] as const
export type RateKind = (typeof RATE_KINDS)[number]
export type RateDraft = Record<RateKind, string>

/** The kinds a price may be left out for: a client that writes no cache has none. */
const OPTIONAL = new Set<RateKind>(['cache_write_5m', 'cache_write_1h'])
const MOST_USD = 100_000
const MOST_PROMPT = 100_000_000
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:/@+[\]-]{0,127}$/u
const NUMBER = /^-?(?:\d+(?:[.,]\d*)?|[.,]\d+)$/u

export interface OwnPriceDraft {
  above: string
  /** Whether a long request pays other prices. */
  long: boolean
  longRates: RateDraft
  model: string
  rates: RateDraft
  since: string
  until: string
}

export interface Problem {
  /** `missing`, `invalid`, `negative`, `before_start` or `overlap`, as the server names them. */
  problem: string
  /** The start of the price it overlaps. */
  about?: string | null
}
/** By field, named as the server names it: `model`, `since`, `prices.input`, `long.above`. */
export type Problems = Partial<Record<string, Problem>>

const blankRates = (): RateDraft => ({
  input: '',
  cached_read: '',
  cache_write_5m: '',
  cache_write_1h: '',
  output: '',
})

export const blankDraft = (model: string, today: string): OwnPriceDraft => ({
  model,
  since: today,
  until: '',
  rates: blankRates(),
  long: false,
  above: '',
  longRates: blankRates(),
})

type Written = Pick<OwnPrice, 'long' | 'prices'>
type Say = (rate: number) => string

/** The fields for prices already known, `say` writing each as the reader would type it. */
export function ratesOf({ prices, long }: Written, say: Say) {
  const typed = (rates: TokenPrices) => {
    const draft = blankRates()
    for (const kind of RATE_KINDS) {
      const rate = rates[kind]
      if (rate !== null) draft[kind] = say(rate)
    }
    return draft
  }
  return {
    rates: typed(prices),
    long: long !== null,
    above: long ? String(long.above) : '',
    longRates: long ? typed(long.prices) : blankRates(),
  }
}

/** The last day a price that ends at a midnight is in force on. */
export const lastDay = (until: string) => localDay(shiftDays(new Date(until), -1))

export const draftOf = (own: OwnPrice, say: Say): OwnPriceDraft => ({
  model: own.model,
  since: localDay(new Date(own.since)),
  until: own.until ? lastDay(own.until) : '',
  ...ratesOf(own, say),
})

const numberOf = (text: string) => Number(text.trim().replace(',', '.'))

function rateProblem(kind: RateKind, text: string): Problem | null {
  if (!text.trim()) return OPTIONAL.has(kind) ? null : { problem: 'missing' }
  if (!NUMBER.test(text.trim())) return { problem: 'invalid' }
  const rate = numberOf(text)
  if (rate < 0) return { problem: 'negative' }
  return rate > MOST_USD ? { problem: 'invalid' } : null
}

function aboveProblem(text: string): Problem | null {
  const typed = text.replaceAll(/\s/gu, '')
  if (!typed) return { problem: 'missing' }
  const above = /^\d+$/u.test(typed) ? Number(typed) : 0
  return above >= 1 && above <= MOST_PROMPT ? null : { problem: 'invalid' }
}

const startOf = (day: string) => dayFrom(day).toISOString().replace('.000Z', 'Z')
const endOf = (day: string) => startOf(localDay(shiftDays(dayFrom(day), 1)))

/** The price the owner already has for a moment this one would be for, on which field, if any. */
function overlap(draft: OwnPriceDraft, others: readonly OwnPrice[]): [string, Problem] | null {
  const since = Date.parse(startOf(draft.since))
  const until = draft.until ? Date.parse(endOf(draft.until)) : Number.POSITIVE_INFINITY
  for (const other of others) {
    if (other.model !== draft.model.trim()) continue
    const start = Date.parse(other.since)
    const end = other.until ? Date.parse(other.until) : Number.POSITIVE_INFINITY
    const said = { problem: 'overlap', about: other.since }
    if (start === since || (start < since && Number.isFinite(end) && end > since))
      return ['since', said]
    if (since < start && Number.isFinite(until) && until > start) return ['until', said]
  }
  return null
}

function daysProblem(draft: OwnPriceDraft, others: readonly OwnPrice[]): [string, Problem] | null {
  if (!dayOf(draft.since)) return ['since', { problem: 'missing' }]
  if (draft.until && draft.until < draft.since) return ['until', { problem: 'before_start' }]
  return overlap(draft, others)
}

function modelProblem(model: string): Problem | null {
  if (!model) return { problem: 'missing' }
  return MODEL.test(model) ? null : { problem: 'invalid' }
}

const ratesOfTier = (tier: 'long' | 'prices', rates: RateDraft) =>
  RATE_KINDS.map((kind) => [`${tier}.${kind}`, rateProblem(kind, rates[kind])] as const)

/** What keeps a draft from being saved, by field; `others` are the owner's other prices. */
export function problemsOf(draft: OwnPriceDraft, others: readonly OwnPrice[]): Problems {
  const checked: (readonly [string, Problem | null])[] = [
    ['model', modelProblem(draft.model.trim())],
    daysProblem(draft, others) ?? ['since', null],
    ...ratesOfTier('prices', draft.rates),
  ]
  if (draft.long)
    checked.push(['long.above', aboveProblem(draft.above)], ...ratesOfTier('long', draft.longRates))
  const found: Problems = {}
  for (const [field, problem] of checked) if (problem) found[field] = problem
  return found
}

const pricesOf = (rates: RateDraft): TokenPrices => ({
  input: numberOf(rates.input),
  cached_read: numberOf(rates.cached_read),
  cache_write_5m: rates.cache_write_5m.trim() ? numberOf(rates.cache_write_5m) : null,
  cache_write_1h: rates.cache_write_1h.trim() ? numberOf(rates.cache_write_1h) : null,
  output: numberOf(rates.output),
})

/** What the server is sent for a draft with no problems. */
export function writeOf(draft: OwnPriceDraft): OwnPriceWrite {
  return {
    model: draft.model.trim(),
    since: startOf(draft.since),
    until: draft.until ? endOf(draft.until) : null,
    prices: pricesOf(draft.rates),
    long: draft.long
      ? { above: Number(draft.above.replaceAll(/\s/gu, '')), prices: pricesOf(draft.longRates) }
      : null,
  }
}
