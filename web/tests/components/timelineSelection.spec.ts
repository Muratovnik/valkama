/** Boundaries at the field, before submission, and through the address a reload reads. */
import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'

import TimelineScopeSelect from '@/pages/analytics/components/TimelineScopeSelect.vue'

import { DEFAULT_VIEW, TIMELINE_SECTION } from '@/shared/api/analyticsAddress.ts'
import type { TimelineScope, TimelineSelection } from '@/shared/api/analyticsAddress.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'

import { throughTheAddress } from '../support/analyticsAddress.ts'

const timeline = { ...DEFAULT_VIEW, by: TIMELINE_SECTION } as const
const cards = (count: number) => Array.from({ length: count }, (_, index) => `MAIN-${index + 100}`)

function field(scope: TimelineScope, stateBytes = 2048) {
  const page = mount(TimelineScopeSelect, {
    props: { view: { ...timeline, timeline: { scope, references: ['old'] } }, stateBytes },
    global: { plugins: [createAppI18n('en')] },
  })
  const input = page.get('input')
  const submit = page.get('button[type="submit"]')
  const send = () => page.get('form').trigger('submit')
  const sent = () => page.emitted<[TimelineSelection]>('selection')?.at(-1)?.[0]
  return { page, input, submit, send, sent }
}

it.each([24, 25, 99, 100])('restores %i distinct full references after a reload', async (count) => {
  const { input, submit, send, sent } = field('items')
  const references = cards(count)
  await input.setValue(` ${references.join(', ')} , MAIN-100 `)
  expect(submit.attributes('disabled')).toBeUndefined()
  await send()
  expect(sent()).toEqual({ scope: 'items', references })
  expect(throughTheAddress({ ...timeline, timeline: sent() }).timeline?.references).toEqual(
    references,
  )
})

it('names the count limit immediately and accepts the corrected list without losing it', async () => {
  const { page, input, submit, send, sent } = field('items')
  await input.setValue(cards(101).join(' '))
  expect(input.attributes('aria-invalid')).toBe('true')
  expect(page.text()).toContain('100')
  expect(submit.attributes('disabled')).toBeDefined()
  await send()
  expect(sent()).toBeUndefined()
  await input.setValue(cards(100).join(', '))
  expect(input.attributes('aria-invalid')).toBeUndefined()
  await send()
  expect(sent()?.references).toEqual(cards(100))
})

it.each(['item', 'goal', 'session'] as const)(
  'checks a single %s before it reaches the address',
  async (scope) => {
    const { page, input, send, sent } = field(scope)
    await input.setValue('one,two')
    expect(page.text()).toContain('only one')
    await input.setValue('a'.repeat(65))
    expect(page.text()).toContain('64')
    await send()
    expect(sent()).toBeUndefined()
    for (const size of [63, 64]) {
      const id = 'a'.repeat(size)
      await input.setValue(id)
      await send()
      expect(sent()).toEqual({ scope, references: [id] })
      expect(throughTheAddress({ ...timeline, timeline: sent() }).timeline).toEqual(sent())
    }
  },
)

it('identifies the overlong reference, even in a short list', async () => {
  const { page, input, send, sent } = field('items')
  await input.setValue(`MAIN-3, ${'X'.repeat(65)}, MAIN-4`)
  expect(page.text()).toContain('2')
  expect(page.text()).toContain('64')
  await send()
  expect(sent()).toBeUndefined()
})

/** Exact UTF-8 bytes of the outer state. Quotes of the selection are escaped a second time. */
function listAt(bytes: number) {
  const references = cards(bytes > 1000 ? 50 : 2)
  const size = () =>
    new TextEncoder().encode(
      JSON.stringify({
        by: 'timeline',
        timeline: JSON.stringify({ scope: 'items', references }),
      }),
    ).length
  references[0] += 'é'
  let remaining = bytes - size()
  for (const [index, reference] of references.entries()) {
    const extra = Math.min(64 - reference.length, remaining)
    references[index] += 'x'.repeat(extra)
    remaining -= extra
  }
  expect(size()).toBe(bytes)
  return references
}

it.each([2048, 160])(
  'uses the %i-byte limit of the current manifest for the entire view',
  async (limit) => {
    const { page, input, submit, send, sent } = field('items', limit)
    await input.setValue(listAt(limit + 1).join(', '))
    expect(page.text()).toContain('link')
    expect(submit.attributes('disabled')).toBeDefined()
    await send()
    expect(sent()).toBeUndefined()
    for (const size of [limit - 1, limit]) {
      const references = listAt(size)
      await input.setValue(references.join(', '))
      expect(input.attributes('aria-invalid')).toBeUndefined()
      await send()
      expect(sent()?.references).toEqual(references)
      expect(throughTheAddress({ ...timeline, timeline: sent() }).timeline).toEqual(sent())
    }
  },
)
