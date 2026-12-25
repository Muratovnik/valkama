/**
 * The search of the left panel's conversations: what of the list it keeps, the ones whose client
 * is closed that stand under them, and what it says where nothing is found or could not be looked for.
 */
import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { liveFrame, liveRow, liveSession, liveSpace } from '../support/liveFrame.ts'
import { drawn, mountRail, row, unmountRails } from '../support/navRail.ts'
import type { Rail } from '../support/navRail.ts'
import { resetOutsideWorld, restoreOutsideWorld } from '../support/openActionHarness.ts'
import { namedSession, sessionNamesAnswer } from '../support/sessionNames.ts'

const NOW = Date.parse('2026-11-10T12:00:00Z')
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()
const ID = (tail: string) => `00000000-0000-4000-8000-00000000${tail}`
const twelve = Array.from({ length: 12 }, (_, index) =>
  liveSession(ID(String(index + 1).padStart(4, '0')), { title: `Topic ${index + 1}` }),
)
const turns = Object.fromEntries(
  twelve.map(({ session }, index) => [
    session,
    { state: 'waiting' as const, since: ago(index + 1) },
  ]),
)
const frameOf = (sessions: typeof twelve, rows: ReturnType<typeof liveRow>[] = []) => ({
  ...liveFrame([liveSpace('MAIN', rows, { sessions })]),
  turns,
})
const section = (wrapper: Rail) => wrapper.get('[data-nav-conversations]')

beforeEach(() => {
  resetOutsideWorld()
  vi.useFakeTimers({ now: NOW, toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout'] })
})

afterEach(() => {
  unmountRails()
  vi.useRealTimers()
  restoreOutsideWorld()
})

describe('the search of the conversations', () => {
  const SEARCH = 'button[aria-label="Find a conversation or its task"]'
  const PAUSE = 200
  /** Types into the open search, and lets the pause in typing pass. */
  async function type(wrapper: Rail, words: string) {
    await section(wrapper).get('input[type="search"]').setValue(words)
    await vi.advanceTimersByTimeAsync(PAUSE)
    await flushPromises()
  }

  it('finds one behind «more» by its task, clears on Escape and gives focus back', async () => {
    vi.stubGlobal('fetch', async () => sessionNamesAnswer([]))
    const task = liveRow('MAIN-31', {
      executor: twelve[11].executor,
      state: 'held',
      title: 'Export the answers',
    })
    const { wrapper } = mountRail({ frame: frameOf(twelve, [task]) })
    const trigger = wrapper.get(SEARCH)
    await trigger.trigger('click')
    await flushPromises()
    const search = section(wrapper).get('input[type="search"]')
    expect(document.activeElement).toBe(search.element)
    await search.setValue('main-31')
    expect(drawn()).toEqual(['Topic 12'])
    await search.setValue('payroll')
    expect(drawn()).toEqual([])
    // Not said before the conversations whose client is closed are looked through too.
    expect(section(wrapper).find('p[role="status"]').exists()).toBe(false)
    await type(wrapper, 'payroll')
    await vi.waitFor(() =>
      expect(section(wrapper).get('p[role="status"]').text()).toBe('No matches'),
    )
    await search.trigger('keydown', { key: 'Escape' })
    expect(drawn()).toHaveLength(10)
    await search.trigger('keydown', { key: 'Escape' })
    await flushPromises()
    expect(search.isVisible()).toBe(false)
    expect(document.activeElement).toBe(trigger.element)
  })

  it('finds under them the ones whose client is closed, and says when it could not look', async () => {
    const asked: string[] = []
    const past = [
      namedSession(ID('0091'), { title: 'Topic of the export', started_at: ago(3 * 1440) }),
      namedSession(ID('0002'), { title: 'Topic 2' }),
    ]
    let served = async () => sessionNamesAnswer(past)
    vi.stubGlobal('fetch', async (url: string) => {
      asked.push(url)
      return served()
    })
    const { wrapper } = mountRail({ frame: frameOf(twelve.slice(0, 2)) })
    await wrapper.get(SEARCH).trigger('click')
    await type(wrapper, 't')
    expect(asked).toEqual([])
    await type(wrapper, 'topic')
    await vi.waitFor(() => expect(drawn()).toEqual(['Topic 1', 'Topic 2', 'Topic of the export']))
    expect(asked).toEqual(['/api/planning/sessions?q=topic'])
    expect(row('Topic of the export').line).toEqual(['began Nov 7', 'orchard'])
    row('Topic of the export').link.click()
    expect(wrapper.emitted('open-session')?.at(-1)).toEqual([
      { client: 'claude', session_id: ID('0091') },
      'Topic of the export',
      '',
    ])
    // What was found keeps to the new words while they are looked for.
    await section(wrapper).get('input[type="search"]').setValue('topic of')
    expect(drawn()).toEqual(['Topic of the export'])
    served = () => Promise.reject(new Error('offline'))
    await type(wrapper, 'nothing')
    await vi.waitFor(() =>
      expect(section(wrapper).get('p[role="status"]').text()).toBe(
        'Conversations could not be read',
      ),
    )
  })
})
