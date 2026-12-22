/**
 * The Work bar's line about triage: every card there and the new ones, those no review has marked,
 * are two numbers, and each is named wherever the filter asks for triage.
 */
import { defineComponent, h } from 'vue'

import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'

import { usePlanningCensus } from '@/pages/planning/composables/usePlanningCensus.ts'
import { useWorkBarLine } from '@/pages/planning/composables/useWorkBarLine.ts'

import type { WorkFilter } from '@/entities/work-item/utils/workFilter.ts'

import type { WorkItemRow } from '@/shared/api/planningModel.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'

import { boardItem, boardWorkflow } from '../fixtures/board.ts'

const SEEN = { seen_at: '2026-11-18T10:00:00Z', seen_by: 'user' }

/** `fresh` new cards in triage, then `left` a review marked, and two ready ones. */
function space(fresh: number, left: number): WorkItemRow[] {
  const waiting = Array.from({ length: fresh + left }, (_, index) =>
    boardItem(100 + index, 'backlog', {
      triage_stack: index < fresh ? { seen_at: null, seen_by: null } : SEEN,
    }),
  )
  return [...waiting, boardItem(10, 'todo'), boardItem(11, 'todo')]
}

function line(filter: WorkFilter, items: WorkItemRow[], locale: 'en' | 'ru' = 'en') {
  const host = defineComponent(() => {
    const { counts, filtered } = usePlanningCensus(() => ({
      chain: null,
      filter,
      grouping: 'none',
      space: items,
      view: 'kanban',
      workflow: boardWorkflow,
    }))
    const said = useWorkBarLine(
      () => ({
        counts: counts.value,
        exclusion: null,
        filtered: filtered.value,
        grouping: 'none',
      }),
      () => filter.closed,
    )
    return () => h('p', said.counts.value)
  })
  return mount(host, { global: { plugins: [createAppI18n(locale)] } })
    .text()
    .replaceAll('\u{A0}', ' ')
}

const all: WorkFilter = { text: '', category: ['triage'] }
const awaiting: WorkFilter = { text: '', triage: true }

it.each([
  ['en', all, [3, 2], '5 in triage, 3 of them new'],
  ['ru', all, [21, 2], '23 не разобрано, из них 21 новая'],
  ['ru', all, [5, 0], '5 не разобрано, из них 5 новых'],
  // Narrowed to the new ones, the line says what they are out of.
  ['en', awaiting, [3, 2], '3 new of 5 in triage'],
  ['ru', awaiting, [2, 3], '2 новые из 5 не разобранных'],
] as const)(
  'names both numbers (%s, %j, new and left %j)',
  (locale, filter, [fresh, left], said) => {
    expect(line(filter, space(fresh, left), locale)).toBe(said)
  },
)

it('counts the open work again for any other filter, whatever it happens to match', () => {
  expect(line({ text: 'MAIN-100' }, space(1, 1))).toBe('1 of 4 open')
  expect(line({ text: '', category: ['triage', 'ready'] }, space(1, 1))).toBe('4 of 4 open')
  expect(line(awaiting, space(0, 2))).toBe('0 of 4 open')
})
