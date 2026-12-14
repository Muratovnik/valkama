import { createI18n } from 'vue-i18n'

import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import AgentSessionUsage from '@/widgets/work-item-inspector/components/AgentSessionUsage.vue'

import { messages, pluralRules } from '@/shared/i18n/index.ts'
import { LOADING_DELAY_MS, LOADING_MIN_SHOWN_MS } from '@/shared/ui/loadingPresence.ts'

import { sessionUsage } from '../fixtures/usage.ts'

const i18n = createI18n({ legacy: false, locale: 'en', messages, pluralRules })

function reading() {
  return mount(AgentSessionUsage, {
    global: { plugins: [i18n] },
    props: { session: null, waiting: true, failed: false },
  })
}

describe('the first read of a session and its replacements', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('reserves the rows immediately but never flashes the wait on a quick answer', async () => {
    const row = reading()
    await vi.advanceTimersByTimeAsync(LOADING_DELAY_MS - 1)
    expect(row.get('.session-usage').attributes('aria-busy')).toBe('true')
    expect(row.get('.session-progress').attributes('aria-hidden')).toBe('true')
    expect(row.findAll('.session-placeholder')).toHaveLength(3)
    await row.setProps({ waiting: false, session: sessionUsage() })
    expect(row.find('.session-progress').exists()).toBe(false)
    expect(row.findAll('.session-usage-row')).toHaveLength(3)
    await vi.advanceTimersByTimeAsync(LOADING_DELAY_MS)
    expect(row.find('[aria-busy]').exists()).toBe(false)
    row.unmount()
  })

  it('keeps the wait readable and replaces it with the entire answer at once', async () => {
    const row = reading()
    await vi.advanceTimersByTimeAsync(LOADING_DELAY_MS)
    expect(row.get('.session-progress').attributes('aria-hidden')).toBeUndefined()
    expect(row.text()).toContain('Loading session usage')
    await row.setProps({ waiting: false, session: sessionUsage() })
    await vi.advanceTimersByTimeAsync(LOADING_MIN_SHOWN_MS - 1)
    expect(row.find('.session-usage-row').exists()).toBe(false)
    expect(row.find('.session-timeline').exists()).toBe(false)
    expect(row.get('.session-usage').attributes('aria-busy')).toBe('true')
    await vi.advanceTimersByTimeAsync(1)
    expect(row.find('.session-progress').exists()).toBe(false)
    expect(row.find('.session-timeline').exists()).toBe(true)
    const totals = row.get('.session-usage-row').text()
    await row.setProps({ waiting: true })
    await vi.advanceTimersByTimeAsync(LOADING_DELAY_MS)
    expect(row.find('.session-progress').exists()).toBe(false)
    expect(row.get('.session-usage-row').text()).toBe(totals)
    await row.setProps({ waiting: false, failed: true })
    expect(row.get('.session-usage-row').text()).toBe(totals)
    expect(row.find('.session-problem').exists()).toBe(true)
    row.unmount()
  })

  it('does not append an error to the placeholder or leave empty rows after failure', async () => {
    const row = reading()
    await vi.advanceTimersByTimeAsync(LOADING_DELAY_MS)
    await row.setProps({ waiting: false, failed: true })
    expect(row.find('.session-problem').exists()).toBe(false)
    await vi.advanceTimersByTimeAsync(LOADING_MIN_SHOWN_MS)
    expect(row.find('.session-progress').exists()).toBe(false)
    expect(row.find('.session-usage-row').exists()).toBe(false)
    expect(row.find('.session-problem').exists()).toBe(true)
    row.unmount()
  })
})
