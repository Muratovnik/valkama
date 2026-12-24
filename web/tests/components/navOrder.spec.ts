import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { liveFrame } from '../support/liveFrame.ts'
import { foldRail, mountRail, spaceRow, spacesOf, unmountRails } from '../support/navRail.ts'

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  vi.restoreAllMocks()
  unmountRails()
})

it('carries a copy of the row and commits only when released over a peer', async () => {
  const wrapper = mountRail().wrapper
  const handle = wrapper.get('[aria-label="Move Analytics"]')
  const peer = wrapper.get('.module-volumes')
  const row = handle.element.closest<HTMLElement>('[data-order-row]')
  if (!row?.parentElement) throw new Error('Missing source row')
  row.parentElement.style.setProperty('--nav-row-height', '28px')
  row.style.minHeight = 'var(--nav-row-height)'
  Object.assign(handle.element, { setPointerCapture: vi.fn() })
  vi.spyOn(document, 'elementFromPoint').mockReturnValue(peer.element)
  const send = (type: string, clientY: number) =>
    handle.trigger(type, { pointerId: 7, isPrimary: true, button: 0, clientX: 120, clientY })
  const copy = () => document.querySelector<HTMLElement>('[data-drag-ghost]')
  await send('pointerdown', 60)
  await send('pointermove', 62)
  expect(copy()).toBeNull()
  await send('pointermove', 102)
  expect(copy()).not.toBeNull()
  expect(copy()?.textContent).toContain('Analytics')
  expect(copy()?.getAttribute('aria-hidden')).toBe('true')
  const copied = copy()?.querySelector('[data-order-row]')
  if (!copied) throw new Error('Missing copied row')
  expect(getComputedStyle(copied).minHeight).toBe('28px')
  const first = copy()?.style.transform
  await send('pointermove', 115)
  expect(copy()?.style.transform).not.toBe(first)
  expect(wrapper.findAll('.app-nav .nav-item-label')[1].text()).toBe('Analytics')
  await send('pointerup', 115)
  await flushPromises()
  expect(copy()).toBeNull()
  expect(wrapper.findAll('.app-nav .nav-item-label')[3].text()).toBe('Analytics')
  expect(wrapper.emitted('navigate')).toBeUndefined()
})

it('moves destinations and keeps the order on the folded rail', async () => {
  let wrapper = mountRail().wrapper
  const labels = () => wrapper.findAll('.app-nav .nav-item-label').map((item) => item.text())
  const moveDown = { key: 'ArrowDown', altKey: true, shiftKey: true }
  const original = labels()
  expect(original.slice(0, 4)).toEqual(['Home', 'Analytics', 'Agent decisions', 'Volumes'])
  const work = wrapper.get<HTMLButtonElement>('.module-planning')
  expect(wrapper.find('[aria-label="Move Home"]').exists()).toBe(true)
  expect(wrapper.get('.module-settings').attributes('aria-keyshortcuts')).toBeUndefined()
  for (const id of ['planning', 'analytics', 'decisions', 'volumes']) {
    const destination = wrapper.get(`.module-${id}`)
    expect(destination.attributes('aria-keyshortcuts')).toContain('Alt+Shift+ArrowUp')
  }
  work.element.focus()
  await work.trigger('keydown', moveDown)
  await flushPromises()
  expect(labels().slice(0, 3)).toEqual(['Analytics', 'Home', 'Agent decisions'])
  expect(document.activeElement).toBe(work.element)
  expect(work.attributes('aria-current')).toBe('page')
  expect(wrapper.emitted('navigate')).toBeUndefined()
  unmountRails()
  foldRail()
  wrapper = mountRail().wrapper
  expect(labels().slice(0, 3)).toEqual(['Analytics', 'Home', 'Agent decisions'])
  expect(wrapper.find('[aria-label="Move Home"]').exists()).toBe(false)
  const analytics = wrapper.get<HTMLButtonElement>('.module-analytics')
  analytics.element.focus()
  await analytics.trigger('keydown', moveDown)
  await flushPromises()
  expect(labels()).toEqual(original)
  expect(document.activeElement).toBe(analytics.element)
  await analytics.trigger('click')
  expect(wrapper.emitted('navigate')).toEqual([['analytics']])
})

const moveDown = { key: 'ArrowDown', altKey: true, shiftKey: true }

it('swaps the two sections by their headings, and keeps their order and folds', async () => {
  const headings = () =>
    wrapper.findAll<HTMLButtonElement>('section button[aria-expanded].section-name')
  const names = () => headings().map((heading) => heading.text())
  let { wrapper } = mountRail({ frame: liveFrame([]) })
  expect(names()).toEqual(['Spaces', 'Conversations'])
  const [spaces] = headings()
  await spaces.trigger('click')
  spaces.element.focus()
  await spaces.trigger('keydown', moveDown)
  await flushPromises()
  expect(names()).toEqual(['Conversations', 'Spaces'])
  expect(document.activeElement).toBe(spaces.element)
  unmountRails()
  wrapper = mountRail({ frame: liveFrame([]) }).wrapper
  expect(names()).toEqual(['Conversations', 'Spaces'])
  expect(headings().map((heading) => heading.attributes('aria-expanded'))).toEqual([
    'true',
    'false',
  ])
})

it('keeps the reader’s order of spaces as they come and go, and no name of any on the device', async () => {
  const keys = ['MAIN', 'NEXT', 'OPS']
  const { wrapper } = mountRail({ spaces: keys })
  const main = spaceRow(wrapper, 'MAIN').get<HTMLAnchorElement>('a')
  expect(main.attributes('aria-keyshortcuts')).toContain('Alt+Shift+ArrowDown')
  main.element.focus()
  await main.trigger('keydown', moveDown)
  await flushPromises()
  expect(spacesOf(wrapper)).toEqual(['NEXT', 'MAIN', 'OPS'])
  expect(document.activeElement).toBe(main.element)
  expect(wrapper.emitted('go')).toBeUndefined()
  unmountRails()
  expect(spacesOf(mountRail({ spaces: ['MAIN', 'OPS'] }).wrapper)).toEqual(['MAIN', 'OPS'])
  unmountRails()
  expect(spacesOf(mountRail({ spaces: [...keys, 'LAST'] }).wrapper)).toEqual([
    'NEXT',
    'MAIN',
    'OPS',
    'LAST',
  ])
  expect(localStorage.getItem('valkama-nav-order')).not.toMatch(/MAIN|NEXT|OPS/u)
})

it('brings the rest into sight when a space is moved past the first five', async () => {
  const six = ['ALFA', 'BRAVO', 'CHARLIE', 'DELTA', 'ECHO', 'FOXTROT']
  const { wrapper } = mountRail({ spaces: six })
  await spaceRow(wrapper, 'ECHO').get('a').trigger('keydown', moveDown)
  await flushPromises()
  expect(spacesOf(wrapper)).toEqual(['ALFA', 'BRAVO', 'CHARLIE', 'DELTA', 'FOXTROT', 'ECHO'])
})
