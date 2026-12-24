/**
 * The spaces of the left panel: names that open boards, the first five in sight with the one on
 * show, the mark of where the reader is, and the same spaces as a menu beside the folded rail.
 */
import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { planningSpaceRoute } from '@/shared/api/planningTarget.ts'

import { liveFrame, liveRow, liveSession, liveSpace } from '../support/liveFrame.ts'
import {
  foldRail,
  kept,
  menuEntries,
  menuWords,
  mountRail,
  spaceRef,
  spaceRow,
  spacesOf,
  unmountRails,
} from '../support/navRail.ts'
import type { Rail } from '../support/navRail.ts'

const SEVEN = ['ALFA', 'BRAVO', 'CHARLIE', 'DELTA', 'ECHO', 'FOXTROT', 'GOLF']
const spaces = (wrapper: Rail) => wrapper.get('[data-nav-spaces]')
const link = (wrapper: Rail, key: string) => spaceRow(wrapper, key).get('a')

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  unmountRails()
  vi.unstubAllGlobals()
})

it('names every space, whether or not any work goes on in it, and a name opens its board', async () => {
  const { wrapper } = mountRail({
    spaces: ['MAIN', 'EMPTY'],
    frame: liveFrame([liveSpace('MAIN', [liveRow('MAIN-1', { state: 'working' })])]),
  })
  expect(spacesOf(wrapper)).toEqual(['MAIN', 'EMPTY'])
  expect(link(wrapper, 'EMPTY').text()).toBe('EMPTY space')
  await link(wrapper, 'EMPTY').trigger('click')
  expect(wrapper.emitted('go')).toEqual([[planningSpaceRoute(spaceRef('EMPTY'))]])
})

describe('the first five', () => {
  it('stand in sight with the one on show, and «more» stays open on this device', async () => {
    const { set, wrapper } = mountRail({ spaces: SEVEN })
    const more = () => spaces(wrapper).get('button.nav-more')
    expect(spacesOf(wrapper)).toEqual(SEVEN.slice(0, 5))
    expect(more().text()).toBe('2 more')
    set({ currentSpace: spaceRef('GOLF') })
    await flushPromises()
    expect(spacesOf(wrapper)).toEqual([...SEVEN.slice(0, 5), 'GOLF'])
    expect(more().text()).toBe('1 more')
    await more().trigger('click')
    expect(spacesOf(wrapper)).toEqual(SEVEN)
    unmountRails()
    expect(spacesOf(mountRail({ spaces: SEVEN }).wrapper)).toEqual(SEVEN)
  })

  it('need no «more» while there are five or fewer', () => {
    const { wrapper } = mountRail({ spaces: SEVEN.slice(0, 5) })
    expect(spacesOf(wrapper)).toHaveLength(5)
    expect(spaces(wrapper).find('button.nav-more').exists()).toBe(false)
  })
})

it('marks the board on show, and hands the mark to the conversation while one is', async () => {
  const session = liveSession('00000000-0000-4000-8000-000000000001', { title: 'Compare exports' })
  const { set, wrapper } = mountRail({
    spaces: ['MAIN', 'NEXT'],
    currentSpace: spaceRef('NEXT'),
    frame: liveFrame([liveSpace('NEXT', [], { sessions: [session] })]),
  })
  const marks = () =>
    [link(wrapper, 'MAIN'), link(wrapper, 'NEXT'), wrapper.get('button[data-part="name"]')].map(
      (each) => each.attributes('aria-current'),
    )
  expect(marks()).toEqual([undefined, 'location', undefined])
  set({ activeSession: session.session })
  await flushPromises()
  expect(marks()).toEqual([undefined, undefined, 'page'])
})

it('folds a section by its name, and keeps the fold on this device', async () => {
  let { wrapper } = mountRail()
  const heading = () => spaces(wrapper).get('button[aria-expanded]')
  expect(heading().text()).toBe('Spaces')
  await heading().trigger('click')
  expect(spaceRow(wrapper, 'MAIN').isVisible()).toBe(false)
  unmountRails()
  wrapper = mountRail().wrapper
  expect(heading().attributes('aria-expanded')).toBe('false')
  await heading().trigger('click')
  expect(spaceRow(wrapper, 'MAIN').isVisible()).toBe(true)
  expect(JSON.parse(localStorage.getItem('valkama-nav-open') ?? '')).toEqual({})
})

// 900px: two 360px panes, the 12px divider and the 64px strip fit (796px); the 260px open
// panel does not (992px), so opening it would move navigation to the top.
it('opens the spaces in a menu beside the folded rail, and leaves the rail as it is', async () => {
  vi.stubGlobal('innerWidth', 900)
  foldRail()
  const { wrapper } = mountRail({ spaces: ['MAIN', 'OPS'], paired: true })
  const before = kept()
  const stillFolded = () => {
    expect(wrapper.get('[data-navigation]').attributes('data-navigation')).toBe('side')
    expect(wrapper.get('[role="separator"]').attributes('aria-valuenow')).toBe('64')
    expect(kept()).toEqual(before)
  }
  const button = wrapper.get('button[aria-label="Spaces"]')
  expect(button.attributes('aria-haspopup')).toBe('menu')
  expect(menuEntries()).toHaveLength(0)
  await button.trigger('keydown', { key: 'Enter' })
  await flushPromises()
  expect(menuWords()).toEqual(['MAIN space', 'OPS space'])
  expect(document.activeElement).toBe(menuEntries()[0])
  stillFolded()
  document.activeElement?.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
  )
  await flushPromises()
  expect(menuEntries()).toHaveLength(0)
  expect(document.activeElement).toBe(button.element)
  await button.trigger('keydown', { key: 'Enter' })
  await flushPromises()
  menuEntries()[1]?.click()
  await flushPromises()
  expect(wrapper.emitted('go')).toEqual([[planningSpaceRoute(spaceRef('OPS'))]])
  stillFolded()
})
