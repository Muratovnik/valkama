/**
 * The graph's key names the marks along its lines (DESIGN.md, the graph's lines): the dots that
 * run along a line work goes on along, beside the live line's own word, while work goes on; and
 * the chevrons that say which way a line runs, beside the lines, while lines are drawn. Each
 * stands with a sample of its mark, and keeps its place unseen while a fold hides every line.
 */
import { createI18n } from 'vue-i18n'

import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import GraphLegend from '@/widgets/work-item-graph/components/GraphLegend.vue'

import { messages, pluralRules } from '@/shared/i18n/index.ts'

const NAMES = {
  ready: null,
  active: null,
  triage: null,
  deferred: null,
  review: null,
  blocked: null,
  done: null,
  containers: null,
}

function key(
  lines: { hasEdges?: boolean; keepEdges?: boolean; moving?: boolean },
  locale: 'en' | 'ru' = 'ru',
) {
  return mount(GraphLegend, {
    props: {
      groups: [],
      names: NAMES,
      hasEdges: lines.hasEdges ?? true,
      keepDone: false,
      keepEdges: lines.keepEdges ?? false,
      moving: lines.moving ?? false,
    },
    global: { plugins: [createI18n({ legacy: false, locale, messages, pluralRules })] },
  })
}

/** The key's words for the lines, in order. */
const words = (wrapper: ReturnType<typeof key>) =>
  wrapper.findAll('.graph-legend-item').map((entry) => entry.text())

describe('the key to the marks along the lines', () => {
  it('names the dots beside the live line and the chevrons after it, each with its sample', () => {
    const wrapper = key({ moving: true })
    expect(words(wrapper)).toEqual([
      'блокирует',
      'контекст',
      'работа идёт',
      'по связи идёт работа',
      'направление связи',
    ])
    expect(wrapper.find('.graph-legend-flow .stroke.live .flow-dot').exists()).toBe(true)
    expect(wrapper.find('.graph-legend-chevron .stroke.solid.chevron').exists()).toBe(true)
    expect(wrapper.findAll('.held')).toHaveLength(0)
    expect(words(key({ moving: true }, 'en')).slice(-2)).toEqual([
      'work runs along the link',
      'which way the link runs',
    ])
  })

  it('names no dots while no work goes on, and no chevron while no line is drawn', () => {
    const still = key({ moving: false })
    expect(still.find('.graph-legend-flow').exists()).toBe(false)
    expect(still.find('.graph-legend-chevron').exists()).toBe(true)
    const bare = key({ hasEdges: false, moving: true })
    expect(bare.find('.graph-legend-chevron').exists()).toBe(false)
    expect(bare.find('.graph-legend-flow').exists()).toBe(true)
  })

  it("keeps the chevron's place unseen while a fold hides every line", () => {
    const folded = key({ hasEdges: false, keepEdges: true })
    expect(folded.get('.graph-legend-chevron').classes()).toContain('held')
    expect(key({}).get('.graph-legend-chevron').classes()).not.toContain('held')
  })
})
