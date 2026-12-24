/**
 * A section's wait in its place (`WaitPlace`). The oracle is the design rule for every wait: its
 * place is held from the start and nothing is painted for the first moments; an outline once seen
 * stays long enough to be seen, though what it waits for has come; the word is said to a screen
 * reader alone, and announced only where the section speaks for its view.
 */
import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createAppI18n } from '@/shared/i18n/index.ts'
import { LOADING_DELAY_MS, LOADING_MIN_SHOWN_MS } from '@/shared/ui/loadingPresence.ts'
import WaitPlace from '@/shared/ui/wait/WaitPlace.vue'

import { waitSeen } from '../fixtures/waits.ts'

const place = (props: { announced?: boolean } = {}) =>
  mount(WaitPlace, {
    global: { plugins: [createAppI18n('en')] },
    props: { form: 'rows' as const, waiting: true, ...props },
    slots: { default: '<p class="content">The rows</p>' },
  })

describe('a section that is read for the first time', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('holds its place unpainted, and gives it to an answer that came inside the delay', async () => {
    const wrapper = place()
    expect(wrapper.get('[aria-busy="true"]').find('[data-form="rows"]').exists()).toBe(true)
    await vi.advanceTimersByTimeAsync(LOADING_DELAY_MS - 1)
    expect(waitSeen(wrapper)).toBe(false)
    expect(wrapper.text()).toBe('')
    await wrapper.setProps({ waiting: false })
    expect(wrapper.find('.content').exists()).toBe(true)
    expect(wrapper.find('[aria-busy]').exists()).toBe(false)
  })

  it('keeps an outline just painted for its minimum, though the answer has come', async () => {
    const wrapper = place()
    await vi.advanceTimersByTimeAsync(LOADING_DELAY_MS)
    expect(waitSeen(wrapper)).toBe(true)
    await wrapper.setProps({ waiting: false })
    await vi.advanceTimersByTimeAsync(LOADING_MIN_SHOWN_MS - 1)
    expect(waitSeen(wrapper)).toBe(true)
    expect(wrapper.find('.content').exists()).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(waitSeen(wrapper)).toBe(false)
    expect(wrapper.find('.content').exists()).toBe(true)
  })

  it('says its word to a screen reader, and announces it only when it speaks for its view', async () => {
    const quiet = place()
    const speaking = place({ announced: true })
    const region = speaking.get('[role="status"]')
    expect(region.text()).toBe('')
    await vi.advanceTimersByTimeAsync(LOADING_DELAY_MS)
    expect(region.text()).toBe('Loading')
    expect(quiet.find('[role="status"]').exists()).toBe(false)
    expect(quiet.get('.visually-hidden').text()).toBe('Loading')
    expect(quiet.get('.wait-outline').attributes('aria-hidden')).toBe('true')
  })
})
