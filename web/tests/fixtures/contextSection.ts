/**
 * The context composition's read as the doubles answer it: the server's own answer over one
 * store of made-up work (`context-section/usage.json`, which `tests/test_analytics_context_section.py`
 * writes and holds to `valkama usage context`), whatever the period and filters, so long as the
 * work the double holds spent anything in them; for a period of none, an answer of no source.
 * The section's figures are then the store's, not the double's work: they are checked against
 * the command (`contextSection.test.ts`), not against the page's other figures.
 */
import type { ContextUsage } from '@/shared/api/analyticsContextApi.ts'

import served from './context-section/usage.json' with { type: 'json' }

/** The answer as the server writes it; JSON's own types are wider than the contract's. */
export interface ContextAnswer {
  interface_version: string
  usage: ContextUsage
}

/** The made-up store's answer, a copy each time, so a test may change its own. */
export const contextAnswer = () => structuredClone(served) as unknown as ContextAnswer

/** Whether a read asks for the context composition. */
export const asksContext = (query: URLSearchParams) =>
  query.get('group_by') === 'context_source' && query.get('listing') === 'true'

/** The answer of no source: an empty period's, with nothing re-read waiting. */
export function noContext(): ContextAnswer {
  const answer = contextAnswer()
  const { usage } = answer
  usage.rows = []
  usage.series = []
  usage.listing = []
  usage.skill_windows = []
  usage.reading = { runs_current: 0, runs_waiting: 0 }
  usage.last_event_at = null
  usage.total = {
    ...usage.total,
    agent_seconds: 0,
    estimated_seconds: 0,
    quality: null,
    tokens: {
      input: 0,
      cached_read: 0,
      cache_write_5m: 0,
      cache_write_1h: null,
      output: 0,
      reasoning: 0,
    },
    estimated_api_cost_usd: 0,
  }
  return answer
}

/**
 * The double's answer to a context read, from its answer to the same read with no grouping
 * (`plain`): the made-up store's when that spent anything, else none.
 */
export function contextServed(plain: unknown): ContextAnswer {
  const total = (plain as { usage?: { total?: { tokens?: Record<string, number | null> } } }).usage
    ?.total
  const spent = Object.values(total?.tokens ?? {}).some((count) => count !== null && count > 0)
  return spent ? contextAnswer() : noContext()
}
