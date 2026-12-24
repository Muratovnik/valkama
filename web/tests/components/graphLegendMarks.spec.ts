/**
 * The graph's key names the marks of the field as the field draws them (DESIGN.md, the graph's
 * lines): each line beside its sample, the dots that run along a line work goes on along only
 * while work goes on, the chevrons that say which way a line runs only while lines are drawn, and
 * last, that the counts take in items of other spaces.
 */
import { createI18n } from 'vue-i18n'

import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import GraphLegend from '@/widgets/work-item-graph/components/GraphLegend.vue'

import { messages, pluralRules } from '@/shared/i18n/index.ts'

const NAMES = {
  ready: null,
  active: null,
  waiting: null,
  triage: null,
  deferred: null,
  review: null,
  blocked: null,
  done: null,
  containers: null,
}

function key(
  drawn: { hasEdges?: boolean; moving?: boolean; shared?: boolean },
  locale: 'en' | 'ru' = 'ru',
) {
  return mount(GraphLegend, {
    props: {
      groups: [],
      names: NAMES,
      hasEdges: drawn.hasEdges ?? true,
      holds: false,
      moving: drawn.moving ?? false,
      shared: drawn.shared ?? false,
      signs: [],
    },
    global: { plugins: [createI18n({ legacy: false, locale, messages, pluralRules })] },
  })
}

/** The key's lines, each as which line it is and its words, in order. */
const lines = (wrapper: ReturnType<typeof key>) =>
  wrapper.findAll('[data-line]').map((entry) => [entry.attributes('data-line'), entry.text()])

describe('the key to the marks along the lines', () => {
  it('names each line and mark beside its sample, the live one with the dots along it', () => {
    const wrapper = key({ moving: true })
    expect(lines(wrapper)).toEqual([
      ['solid', 'блокирует'],
      ['dashed', 'находка или связь'],
      ['chevron', 'направление связи'],
      ['live', 'работа идёт'],
      ['flow', 'по связи идёт работа'],
    ])
    expect(wrapper.find('[data-line="flow"] .stroke.live .flow-dot').exists()).toBe(true)
    expect(wrapper.find('[data-line="chevron"] .stroke.solid.chevron').exists()).toBe(true)
    expect(lines(key({ moving: true }, 'en')).map(([, words]) => words)).toEqual(
      expect.arrayContaining(['work runs along the link', 'which way the link runs']),
    )
  })

  it('names no live line while no work goes on, and no other while none is drawn', () => {
    const which = (wrapper: ReturnType<typeof key>) => lines(wrapper).map(([line]) => line)
    expect(which(key({ moving: false }))).toEqual(['solid', 'dashed', 'chevron'])
    expect(which(key({ hasEdges: false, moving: true }))).toEqual(['live', 'flow'])
    expect(which(key({ hasEdges: false }))).toEqual([])
  })

  it('says last that the counts take in items of other spaces, and only when they do', () => {
    const note = 'В итогах графа учтены задачи из других пространств.'
    expect(key({ shared: true }).text().endsWith(note)).toBe(true)
    expect(key({ shared: false }).text()).not.toContain(note)
  })
})
