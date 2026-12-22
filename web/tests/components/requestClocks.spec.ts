import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import RequestCard from '@/features/input-requests/components/RequestCard.vue'
import RequestLater from '@/features/input-requests/components/RequestLater.vue'
import { EMPTY_DRAFT } from '@/features/input-requests/utils/validateAnswers.ts'

import { createAppI18n } from '@/shared/i18n/index.ts'

import { requestEntry } from '../support/inputRequests.ts'

beforeEach(() => {
  // The server reads a day as its midnight in UTC, whatever the reader's own clock says.
  vi.useFakeTimers({ now: new Date('2030-12-31T23:59:59Z') })
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

const plugins = () => [createAppI18n('en')]
it.each(['tick', 'press'])(
  'checks the chosen day again on the next %s, once it has come',
  async (action) => {
    const wrapper = mount(RequestLater, {
      props: {
        entry: requestEntry(),
        panelId: 'choice',
        busy: false,
        sending: false,
        disabled: false,
        value: '2031-01-01',
      },
      global: { plugins: plugins() },
    })
    const button = wrapper.get('button')
    expect(button.attributes('disabled')).toBeUndefined()
    if (action === 'tick') await vi.advanceTimersByTimeAsync(60_000)
    else {
      vi.setSystemTime(new Date('2031-01-01T00:00:01Z'))
      await button.trigger('click')
    }
    expect(button.attributes('disabled')).toBeDefined()
    expect(wrapper.text()).toContain('That day has come. Choose a later one.')
    expect(wrapper.emitted('put-off')).toBeUndefined()
    await wrapper.setProps({ value: '2031-01-02' })
    await button.trigger('click')
    expect(wrapper.emitted('put-off')).toHaveLength(1)
  },
)

it('shares a second hand only while some pending deadline is ahead', async () => {
  const interval = vi.spyOn(globalThis, 'setInterval')
  const clear = vi.spyOn(globalThis, 'clearInterval')
  const card = (entry = requestEntry()) =>
    mount(RequestCard, {
      props: { entry, draft: EMPTY_DRAFT, standalone: false },
      global: { plugins: plugins() },
    })
  card()
  const seconds = () => interval.mock.calls.filter(([, ms]) => ms === 1000)
  expect(seconds()).toHaveLength(0)
  const timed = requestEntry()
  timed.request.expires_at = new Date(Date.now() + 1000).toISOString()
  const a = card(timed)
  const b = card(timed)
  expect(seconds()).toHaveLength(1)
  const timer = interval.mock.results[interval.mock.calls.findIndex(([, ms]) => ms === 1000)]?.value
  expect(a.get('fieldset').attributes('disabled')).toBeUndefined()
  await vi.advanceTimersByTimeAsync(1000)
  expect(a.get('fieldset').attributes('disabled')).toBeDefined()
  expect(b.get('fieldset').attributes('disabled')).toBeDefined()
  expect(clear).toHaveBeenCalledWith(timer)
})
