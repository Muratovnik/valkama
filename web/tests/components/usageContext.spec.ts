/**
 * «What the context went to» on an item's Analytics tab: the read's first five sources, the rest and
 * what no record explains, each with its share of the work's tokens and its cost, which add up to
 * 100 % and to the head's cost; a goal's says it counts the contents; a running turn's rows say
 * so; while runs are read again a line says where they stand; with no context, no block. Every
 * expected figure is the fixture's own (`contextUsage`): shares of 31, 14, 9, 7, 6, 30 and 3 per
 * cent and costs that add up to $240.67.
 */
import { describe, expect, it, vi } from 'vitest'

import { shareOut } from '@/widgets/work-item-inspector/utils/contextRows.ts'

import type { ItemUsage } from '@/shared/api/planningUsageApi.ts'

import { contextUsage, NO_TOKENS, noUsage, richUsage } from '../fixtures/usage.ts'
import { serveGoalVolumes } from '../support/volumesDouble.ts'
import { mountSummary } from './usageSummaryHost.ts'

type Wrapper = ReturnType<typeof mountSummary>

/** Each row of the block as it is read, by its hook: its name and its two figures. */
function rowsOf(wrapper: Wrapper) {
  return wrapper
    .findAll('[data-breakdown="context"] [data-source]')
    .map((row) => [
      row.get('.work-usage-name').text(),
      ...row.findAll('[data-fact]').map((fact) => fact.text()),
    ])
}

const block = (wrapper: Wrapper) => wrapper.find('[data-breakdown="context"]')

describe('what the context went to', () => {
  it('names the first five sources, the rest and the unattributed, by share and cost', () => {
    const wrapper = mountSummary(richUsage({ context: contextUsage() }))
    expect(rowsOf(wrapper)).toEqual([
      ['Bash', '31%', '≈\u{A0}$69.82'],
      ['Read', '14%', '≈\u{A0}$31.28'],
      ['skill: plugin:docs-assistant:changelog-review', '9%', '≈\u{A0}$19.25'],
      ['mcp:valkama/get_work_item', '7%', '≈\u{A0}$16.84'],
      ['Model output', '6%', '≈\u{A0}$33.69'],
      ['Other', '30%', '≈\u{A0}$62.57'],
      ['Not attributed', '3%', '≈\u{A0}$7.22'],
    ])
    const bars = block(wrapper).findAll<HTMLElement>('.context-share')
    expect(bars.map((bar) => bar.element.style.inlineSize)).toEqual([
      '31%',
      '14%',
      '9%',
      '7%',
      '6%',
      '30%',
      '3%',
    ])
    expect(block(wrapper).attributes('aria-label')).toBe('What the context went to')
    expect(wrapper.findAll('[data-source]').map((row) => row.attributes('data-source'))).toEqual([
      'tool/Bash',
      'tool/Read',
      'skill/plugin:docs-assistant:changelog-review',
      'tool/mcp:valkama/get_work_item',
      'output/response',
      'rest',
      'unattributed',
    ])
    // Nothing is read again, so no line says so; the partial case below shows it present.
    expect(wrapper.find('[data-part="rereading"]').exists()).toBe(false)
  })

  it('says the same in Russian', () => {
    const wrapper = mountSummary(richUsage({ context: contextUsage() }), { locale: 'ru' })
    const rows = rowsOf(wrapper)
    expect(rows).toHaveLength(7)
    expect(rows[2]).toEqual([
      'навык: plugin:docs-assistant:changelog-review',
      '9\u{A0}%',
      '≈\u{A0}19,25\u{A0}$',
    ])
    expect(rows.slice(4).map(([name]) => name)).toEqual([
      'Ответ модели',
      'Остальное',
      'Не разнесено',
    ])
    expect(block(wrapper).attributes('aria-label')).toBe('На что ушёл контекст')
  })

  it('shares out the cost to the cent the head says, and the tokens to a hundred', () => {
    // Three sources of a third each: $1.00 and 100 % do not divide, so the first take the odd one.
    const third = { ...NO_TOKENS, input: 1000 }
    const line = (subject: string) => ({
      class: 'tool' as const,
      subject,
      tokens: third,
      estimated_api_cost_usd: 1 / 3,
      unpriced_tokens: 0,
      calls: 1,
      appended_tokens: 0,
      estimated_tokens: 0,
      attribution: 'measured' as const,
      provisional: false,
    })
    const context = {
      ...contextUsage(),
      sources: ['A', 'B', 'C'].map((subject) => line(subject)),
      rest: null,
      unattributed: [],
    }
    const wrapper = mountSummary(
      richUsage({ estimated_api_cost_usd: 1, tokens: { ...NO_TOKENS, input: 3000 }, context }),
    )
    expect(rowsOf(wrapper)).toEqual([
      ['A', '34%', '≈\u{A0}$0.34'],
      ['B', '33%', '≈\u{A0}$0.33'],
      ['C', '33%', '≈\u{A0}$0.33'],
    ])
  })

  it('names a source of every class, and says a share under a per cent and a cost with no price', () => {
    const measures = {
      unpriced_tokens: 0,
      calls: 1,
      appended_tokens: 0,
      estimated_tokens: 0,
      attribution: 'measured' as const,
      provisional: false,
    }
    const source = (
      klass: NonNullable<ItemUsage['context']>['sources'][number]['class'],
      subject: string | null,
      input: number,
      cost: number | null = 1,
    ) => ({
      class: klass,
      subject,
      tokens: { ...NO_TOKENS, input },
      estimated_api_cost_usd: cost,
      ...measures,
    })
    const context = {
      ...contextUsage(),
      sources: [
        source('instructions', 'project', 5000),
        source('hook', 'SessionStart', 3000),
        source('skill', '*', 1500),
        source('base', null, 495),
        source('user', 'text', 5, null),
      ],
      rest: null,
      unattributed: [],
    }
    const wrapper = mountSummary(
      richUsage({ estimated_api_cost_usd: 4, tokens: { ...NO_TOKENS, input: 10_000 }, context }),
    )
    expect(rowsOf(wrapper)).toEqual([
      ['Instructions: Project file', '50%', '≈\u{A0}$1.00'],
      ['Hooks: SessionStart', '30%', '≈\u{A0}$1.00'],
      ['Skill list', '15%', '≈\u{A0}$1.00'],
      ['System part', '5%', '≈\u{A0}$1.00'],
      ['Person: Messages', '<\u{A0}1%', 'no data'],
    ])
  })

  it('says a goal counts its contents', ({ onTestFinished }) => {
    onTestFinished(() => {
      vi.unstubAllGlobals()
    })
    serveGoalVolumes([])
    const wrapper = mountSummary(richUsage({ scope: 'tree', context: contextUsage() }), {
      container: true,
    })
    expect(block(wrapper).attributes('aria-label')).toBe(
      'What the context went to, with the contents',
    )
  })

  it('marks the rows a running turn holds tokens of', () => {
    const wrapper = mountSummary(
      richUsage({ context: contextUsage({ running: ['Bash', 'response'] }) }),
    )
    const names = rowsOf(wrapper).map(([name]) => name)
    expect(names.filter((name) => name.endsWith(' · running'))).toEqual([
      'Bash · running',
      'Model output · running',
    ])
    expect(names).toContain('Read')
  })

  it('says where the runs still read again stand', () => {
    const wrapper = mountSummary(richUsage({ context: contextUsage({ unread: 0.4 }) }))
    // 1 − 0.97 × 0.6 of the tokens, and $240.67 less what the read part cost.
    expect(rowsOf(wrapper).at(-1)).toEqual(['Not attributed', '42%', '≈\u{A0}$100.60'])
    expect(wrapper.get('[data-part="rereading"]').text()).toBe(
      'Part of the item’s runs is still being re-read; it stands in “Not attributed”.',
    )
  })

  it('draws no block with no context, and none of the tab with no work', () => {
    const none = mountSummary(richUsage())
    expect(none.find('.work-usage').exists()).toBe(true)
    expect(block(none).exists()).toBe(false)
    none.unmount()
    const empty = mountSummary(noUsage({ context: contextUsage() }))
    expect(empty.find('.work-usage').exists()).toBe(false)
    expect(block(empty).exists()).toBe(false)
  })
})

describe('sharing out a whole', () => {
  it('gives the units left to the largest remainders, the first of equals first', () => {
    expect(shareOut(100, [1, 1, 1])).toEqual([34, 33, 33])
    expect(shareOut(10, [0.26, 0.34, 0.4])).toEqual([3, 3, 4])
    expect(shareOut(7, [0, 0])).toEqual([0, 0])
    expect(shareOut(5, [2, 0, 3])).toEqual([2, 0, 3])
  })
})
