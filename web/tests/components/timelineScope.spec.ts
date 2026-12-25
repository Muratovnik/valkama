import { defineComponent, ref } from 'vue'

/**
 * Whose time the timeline and the waits read, chosen by name. The oracle is the reader's: what is
 * on show before a choice, what the field offers and in what order, what a choice asks for once
 * the address has carried it, and what is said where nothing can be shown.
 */
import { flushPromises, mount } from '@vue/test-utils'
import { expect, it } from 'vitest'

import { useTimelineScope } from '@/pages/analytics/composables/useTimelineScope.ts'

import { DEFAULT_VIEW, TIMELINE_SECTION } from '@/shared/api/analyticsAddress.ts'
import type { AnalyticsView, TimelineSelection } from '@/shared/api/analyticsAddress.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'

import { serveUsage, task, value } from '../fixtures/analytics.ts'
import type { TimedStretch } from '../fixtures/analytics.ts'
import { throughTheAddress } from '../support/analyticsAddress.ts'
import { stubAnalyticsReads } from '../support/analyticsReads.ts'

const conversation = (id: string, title: string) => ({ ...value(id), title })
const GOAL = { ...task(9, 'Ship the reader'), kind: 'goal' as const }
const FIX = { ...task(1, 'Fix the import'), kind: 'task' as const }
const TEST = { ...task(2, 'Test the import'), kind: 'task' as const }

/** An hour ago, so that the period the page opens on holds it on any day. */
const at = new Date(Date.now() - 3_600_000)
const WORK: TimedStretch[] = [
  {
    at,
    group: { executor: conversation('s-short', 'A short question'), work_item: TEST },
    spend: { seconds: 60 },
  },
  {
    at,
    group: { executor: conversation('s-long', 'The import, end to end'), work_item: FIX },
    spend: { seconds: 900 },
  },
  {
    at,
    group: { executor: conversation('s-goal', 'Planning the reader'), work_item: GOAL },
    spend: { seconds: 300 },
  },
]

async function choosing({
  allowAll = false,
  answer = (query: URLSearchParams): unknown => serveUsage(WORK, query),
  stateBytes = 2048,
  timeline = undefined as TimelineSelection | undefined,
} = {}) {
  const reads = stubAnalyticsReads(answer)
  const view = ref<AnalyticsView>({ ...DEFAULT_VIEW, by: TIMELINE_SECTION, timeline })
  const page = mount(
    defineComponent({
      setup: () => ({
        scope: useTimelineScope({
          allowAll,
          refreshes: () => 0,
          scope: () => ({ projectId: null, space: null }),
          // As the page does: what is chosen comes back to the field through the address.
          select: (selection) => {
            view.value = throughTheAddress({ ...view.value, timeline: selection })
          },
          stateBytes: () => stateBytes,
          view: () => view.value,
        }),
      }),
      render: () => null,
    }),
    { global: { plugins: [createAppI18n('en')] } },
  )
  await flushPromises()
  const { scope } = page.vm as unknown as { scope: ReturnType<typeof useTimelineScope> }
  const names = () => scope.listed.value.map(({ label }) => label)
  return { names, reads, scope, view }
}

it('opens on the conversation that worked most, with nothing chosen in the address', async () => {
  const { names, scope, view } = await choosing()
  expect(names()).toEqual(['The import, end to end', 'Planning the reader', 'A short question'])
  expect(scope.shown.value).toEqual({ scope: 'session', references: ['s-long'] })
  expect(scope.chosen.value).toEqual(['s-long'])
  expect(view.value.timeline).toBeUndefined()
})

it('asks for the whole period where a section takes it, and reads no names for it', async () => {
  const { reads, scope } = await choosing({ allowAll: true })
  expect(scope.kind.value).toBe('all')
  expect(scope.shown.value).toBeUndefined()
  expect(scope.vacant.value).toBeNull()
  expect(reads.asked).toEqual([])
})

it.each([
  ['one task', ['MAIN-1'], 'item'],
  ['one goal', ['MAIN-9'], 'goal'],
  ['a goal beside a task', ['MAIN-9', 'MAIN-2'], 'items'],
])('takes %s at once and asks for it in its own form', async (_, references, scopeAsked) => {
  const { scope, view } = await choosing()
  scope.chooseKind('work')
  await flushPromises()
  expect(scope.shown.value).toBeUndefined()
  expect(scope.vacant.value).toBe('Choose a task or a goal')
  scope.choose(references)
  expect(view.value.timeline).toEqual({ scope: scopeAsked, references })
  expect(scope.chosen.value).toEqual(references)
})

it('keeps a choice the period holds no work of, under its own name', async () => {
  const { names, scope } = await choosing({ timeline: { scope: 'item', references: ['MAIN-77'] } })
  expect(scope.chosen.value).toEqual(['MAIN-77'])
  expect(names()).toHaveLength(4)
  expect(names().at(-1)).toBe('MAIN-77')
})

it('names an item by its reference where an earlier link gave its id', async () => {
  const { names, scope } = await choosing({
    timeline: { scope: 'goal', references: [GOAL.id ?? ''] },
  })
  expect(scope.chosen.value).toEqual([GOAL.reference])
  expect(names()).toHaveLength(3)
})

it('keeps the choice before one the link cannot hold, and says why', async () => {
  const chosen: TimelineSelection = { scope: 'items', references: ['MAIN-1', 'MAIN-2'] }
  const { scope, view } = await choosing({ stateBytes: 100, timeline: chosen })
  scope.choose([...chosen.references, ...Array.from({ length: 20 }, (_, at) => `MAIN-${at + 100}`)])
  expect(scope.refused.value).toContain('The link is too long')
  expect(view.value.timeline).toEqual(chosen)
  scope.choose(['MAIN-1'])
  expect(scope.refused.value).toBe('')
  expect(view.value.timeline).toEqual({ scope: 'item', references: ['MAIN-1'] })
})

it('says that nothing worked in the period, and that the names could not be read', async () => {
  const idle = await choosing({ answer: (query) => serveUsage([], query) })
  expect(idle.scope.shown.value).toBeUndefined()
  expect(idle.scope.vacant.value).toBe('No conversation worked in this period')
  const failed = await choosing({ answer: () => ({ status: 500 }) })
  expect(failed.scope.vacant.value).toBe('The names could not load')
})

it('claims nothing while the names are being read', async () => {
  const { reads, scope } = await choosing({ answer: () => 'hold' })
  expect(reads.held).toHaveLength(1)
  expect(scope.waiting.value).toBe(true)
  expect(scope.vacant.value).toBeNull()
})
