/**
 * The two times of an item's work, each by its own name. The oracle is the requirement: the
 * card's line names its first time as the time on the clock, «Time spent», and where
 * agents worked side by side, so that the sum of each one's time says another figure, that sum
 * stands beside it as «Agent time», the name Analytics gives the same sum; the Analytics tab names
 * them alike. Where the two say one figure, the agents' time is not said again.
 */
import type { VueWrapper } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import InspectorUsageLine from '@/widgets/work-item-inspector/components/InspectorUsageLine.vue'

import { richUsage } from '../fixtures/usage.ts'
import { mountSummary } from './usageSummaryHost.ts'

const words = (text: string) => text.replaceAll(/\s+/gu, ' ').trim()

/** Each reading has both a label and a figure. */
const facts = (line: VueWrapper) =>
  Object.fromEntries(
    line.findAll('[data-fact]').map((fact) => {
      const label = words(fact.get('.metric-label').text())
      return [fact.attributes('data-fact'), [label, words(fact.get('.metric-value').text())]]
    }),
  )

describe('the two times on the card', () => {
  it('names the time on the clock and the agents’ time beside it, each its own', () => {
    // Two agents side by side: 7 h 38 min passed, and the two spent 11 h 14 min together.
    const line = mountSummary(richUsage({ quality: 'observed' }), { part: InspectorUsageLine })
    const said = facts(line)
    expect(said.time).toEqual(['Time spent', '7 h 38 min'])
    expect(said.agents).toEqual(['Agent time', '11 h 14 min'])
    expect(said.tokens).toEqual(['New tokens', '18.3M'])
    expect(said.cost[0]).toBe('Cost')
    expect(Object.keys(said)).toEqual(['time', 'agents', 'cost', 'tokens'])
  })

  it.each([
    [0, 0, '≈ $0.00'],
    [null, 0, 'no data'],
    [null, 80, 'no price'],
    [0.23, 80, '≈ $0.23 (partial)'],
  ] as const)('reports cost %s with %s unpriced tokens', (amount, missing, expected) => {
    const line = mountSummary(
      richUsage({ estimated_api_cost_usd: amount, unpriced_tokens: missing }),
      { part: InspectorUsageLine },
    )
    expect(facts(line).cost).toEqual(['Cost', expected])
  })

  it('names them in Russian', () => {
    const line = mountSummary(richUsage({ quality: 'observed' }), {
      part: InspectorUsageLine,
      locale: 'ru',
    })
    const said = facts(line)
    expect(said.time).toEqual(['Затраченное время', '7 ч 38 мин'])
    expect(said.agents).toEqual(['Время агентов', '11 ч 14 мин'])
  })

  it('does not say the agents’ time again where it is the time on the clock', () => {
    const line = mountSummary(
      richUsage({ quality: 'observed', elapsed_seconds: 3600, agent_seconds: 3600 }),
      { part: InspectorUsageLine },
    )
    expect(Object.keys(facts(line))).toEqual(['time', 'cost', 'tokens'])
    expect(facts(line).time).toEqual(['Time spent', '1 h'])
  })

  it('names them alike on the Analytics tab', () => {
    const tab = mountSummary(richUsage({ quality: 'observed' }))
    const text = words(tab.text())
    expect(text).toContain('Time spent 7 h 38 min')
    expect(text).toContain('Agent time 11 h 14 min')
  })
})
