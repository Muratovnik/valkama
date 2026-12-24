/**
 * How much room the left panel takes: the width a reader drags it to, the folded strip, and the
 * top bar it becomes where the window has no room beside the work.
 */
import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { liveFrame, liveRow, liveSpace } from '../support/liveFrame.ts'
import { foldRail, menuEntries, mountRail, unmountRails } from '../support/navRail.ts'

const startDrag = async (preferred: number, x = preferred) => {
  const width = 'valkama-navigation-width'
  localStorage.setItem(width, String(preferred))
  const edge = mountRail().wrapper.get('[role="separator"]')
  const down = { button: 0, pointerId: 3, clientX: x }
  await edge.trigger('pointerdown', down)
  return { down, edge, width }
}

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  unmountRails()
  vi.unstubAllGlobals()
})

it('keeps the preferred width when the window clamps a stationary grip', async () => {
  vi.stubGlobal('innerWidth', 800)
  const { down, edge, width } = await startDrag(480, 300)
  expect(edge.attributes('aria-valuenow')).toBe('300')
  await edge.trigger('pointerup', down)
  expect(localStorage.getItem(width)).toBe('480')
  vi.stubGlobal('innerWidth', 1280)
  window.dispatchEvent(new Event('resize'))
  await flushPromises()
  expect(edge.attributes('aria-valuenow')).toBe('480')
})

it('does not save a preview when a key is pressed during a cancelled drag', async () => {
  const { down, edge, width } = await startDrag(260)
  await edge.trigger('pointermove', { ...down, clientX: 302 })
  await edge.trigger('keydown', { key: 'ArrowRight' })
  await edge.trigger('keydown', { key: 'Escape' })
  expect(edge.attributes('aria-valuenow')).toBe('260')
  expect(localStorage.getItem(width)).toBe('260')
})

it('commits the final pointer position even when the last move was elsewhere', async () => {
  const { down, edge, width } = await startDrag(260)
  await edge.trigger('pointermove', { ...down, clientX: 302 })
  expect(edge.attributes('aria-valuenow')).toBe('302')
  expect(localStorage.getItem(width)).toBe('260')
  await edge.trigger('pointerup', { ...down, clientX: 320 })
  expect(edge.attributes('aria-valuenow')).toBe('320')
  expect(localStorage.getItem(width)).toBe('320')
})

it('restores a folded rail at its previous width and cancels an unfinished gesture', async () => {
  const width = 'valkama-navigation-width'
  localStorage.setItem(width, '348')
  let wrapper = mountRail().wrapper
  const edge = () => wrapper.get('[role="separator"]')
  const now = () => edge().attributes('aria-valuenow')
  const down = { button: 0, pointerId: 3, clientX: 348 }
  const pull = async () => {
    await edge().trigger('pointerdown', down)
    await edge().trigger('pointermove', { ...down, clientX: 102 })
    expect(now()).toBe('64')
  }
  await pull()
  await edge().trigger('pointercancel', down)
  expect(now()).toBe('348')
  expect(localStorage.getItem(width)).toBe('348')
  await pull()
  await edge().trigger('pointerup', { ...down, clientX: 102 })
  expect(localStorage.getItem(width)).toBe('64')
  unmountRails()
  wrapper = mountRail().wrapper
  expect(now()).toBe('64')
  await edge().trigger('keydown', { key: 'Enter' })
  expect(now()).toBe('348')
  await wrapper.get('[aria-label="Collapse navigation"]').trigger('click')
  expect(now()).toBe('64')
  await wrapper.get('[aria-label="Expand navigation"]').trigger('click')
  expect(now()).toBe('348')
})

it('shows a labelled menu on a phone and closes it when a destination is chosen', async () => {
  vi.stubGlobal('innerWidth', 390)
  const wrapper = mountRail({ connection: 'connecting' }).wrapper
  expect(wrapper.get('[data-navigation]').attributes('data-navigation')).toBe('top')
  const menu = wrapper.get('button[aria-label="Sections"]')
  expect(menu.text()).toBe('Sections')
  await menu.trigger('click')
  await flushPromises()
  const analytics = [...document.querySelectorAll<HTMLButtonElement>('nav button')].find(
    (item) => item.textContent?.trim() === 'Analytics',
  )
  expect(analytics).toBeDefined()
  analytics?.click()
  await flushPromises()
  expect(wrapper.emitted('navigate')).toEqual([['analytics']])
  expect(menu.attributes('aria-expanded')).toBe('false')
})

it('gives focus to the sections of the top bar when the window has no room for the rail', async () => {
  vi.stubGlobal('innerWidth', 800)
  foldRail()
  const { set, wrapper } = mountRail({ frame: liveFrame([liveSpace('MAIN', [liveRow('MAIN-1')])]) })
  set({ paired: true })
  await flushPromises()
  const menu = wrapper.get('button[aria-label="Spaces"]')
  await menu.trigger('keydown', { key: 'Enter' })
  await flushPromises()
  expect(document.activeElement).toBe(menuEntries()[0])
  vi.stubGlobal('innerWidth', 780)
  window.dispatchEvent(new Event('resize'))
  await flushPromises()
  expect(menuEntries()).toHaveLength(0)
  expect(document.activeElement).toBe(wrapper.get('button[aria-label="Sections"]').element)
})

it.each([{ connection: 'connecting' }, { connection: 'reconnecting' }] as const)(
  'keeps every destination in reach whatever the stream does: %o',
  ({ connection }) => {
    const { wrapper } = mountRail({ connection })
    const destinations = wrapper.findAll('nav .nav-item-label').map((label) => label.text())
    expect(destinations).toEqual([
      'Home',
      'Analytics',
      'Agent decisions',
      'Volumes',
      'Memory',
      'Settings',
    ])
  },
)
