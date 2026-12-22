import { createPinia, setActivePinia } from 'pinia'

import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { useLiveWorkStore } from '@/shared/stores/liveWorkStore.ts'

import { busyFrame, liveFrame, liveSession, liveSpace } from '../support/liveFrame.ts'
import { foldRail, mountRail, rail, SCOPE, unmountRails } from '../support/navRail.ts'

beforeEach(() => {
  setActivePinia(createPinia())
  localStorage.clear()
})

afterEach(() => {
  vi.restoreAllMocks()
  unmountRails()
})

it('carries a copy of the row and commits only when released over a peer', async () => {
  const wrapper = mountRail('live')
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

it('moves modules across headings and keeps the order on the folded rail', async () => {
  let wrapper = mountRail('live')
  const labels = () => wrapper.findAll('.app-nav .nav-item-label').map((item) => item.text())
  const moveDown = { key: 'ArrowDown', altKey: true, shiftKey: true }
  const original = labels()
  expect(original.slice(0, 4)).toEqual(['Spaces', 'Analytics', 'Agent decisions', 'Volumes'])
  const work = wrapper.get<HTMLButtonElement>('.module-planning')
  expect(wrapper.find('[aria-label="Move Spaces"]').exists()).toBe(true)
  expect(wrapper.get('.module-settings').attributes('aria-keyshortcuts')).toBeUndefined()
  for (const id of ['planning', 'analytics', 'decisions', 'volumes']) {
    const destination = wrapper.get(`.module-${id}`)
    expect(destination.attributes('aria-keyshortcuts')).toContain('Alt+Shift+ArrowUp')
  }
  work.element.focus()
  await work.trigger('keydown', moveDown)
  await flushPromises()
  expect(labels().slice(0, 3)).toEqual(['Analytics', 'Spaces', 'Agent decisions'])
  expect(document.activeElement).toBe(work.element)
  expect(work.attributes('aria-current')).toBe('page')
  expect(wrapper.emitted('navigate')).toBeUndefined()
  unmountRails()
  foldRail()
  wrapper = mountRail('live')
  expect(labels().slice(0, 3)).toEqual(['Analytics', 'Spaces', 'Agent decisions'])
  expect(wrapper.find('[aria-label="Move Spaces"]').exists()).toBe(false)
  const analytics = wrapper.get<HTMLButtonElement>('.module-analytics')
  analytics.element.focus()
  await analytics.trigger('keydown', moveDown)
  await flushPromises()
  expect(labels()).toEqual(original)
  expect(document.activeElement).toBe(analytics.element)
  await analytics.trigger('click')
  expect(wrapper.emitted('navigate')).toEqual([['analytics']])
})

it('moves either list by its heading and remembers the order and folds', async () => {
  const frame = busyFrame()
  let { wrapper } = rail(frame)
  const headings = () => wrapper.findAll('.nav-entry-fold, .spaces-toggle')
  const work = () => wrapper.get<HTMLButtonElement>('.nav-entry-fold')
  const spaces = () => wrapper.get<HTMLButtonElement>('.spaces-toggle')
  const move = { altKey: true, shiftKey: true, key: 'ArrowDown' }
  expect(headings()[0].element).toBe(work().element)
  await work().trigger('click')
  work().element.focus()
  await work().trigger('keydown', move)
  await flushPromises()
  expect(headings()[0].element).toBe(spaces().element)
  expect(document.activeElement).toBe(work().element)
  unmountRails()
  wrapper = rail(frame).wrapper
  expect(headings()[0].element).toBe(spaces().element)
  expect(work().attributes('aria-expanded')).toBe('false')
  spaces().element.focus()
  await spaces().trigger('keydown', move)
  await flushPromises()
  expect(headings()[0].element).toBe(work().element)
  expect(document.activeElement).toBe(spaces().element)
})

it('keeps a personal order without changing queue urgency, scope or selection', async () => {
  const next = liveSpace('NEXT', [], { sessions: [liveSession('review')] })
  const main = liveSpace('MAIN', [], {
    sessions: [
      liveSession('first', { title: 'Release notes', asks: true }),
      liveSession('second', { title: 'Review design' }),
    ],
  })
  const store = useLiveWorkStore()
  store.accept(liveFrame([main, next]))
  let wrapper = mountRail('live')
  const spaces = () =>
    wrapper.findAll('[data-nav-space]').map((row) => row.attributes('data-nav-space'))
  const chats = () =>
    wrapper
      .findAll('[data-nav-space="MAIN"] [data-nav-session]')
      .map((row) => row.attributes('data-nav-session'))
  const moveDown = { key: 'ArrowDown', altKey: true, shiftKey: true }
  const section = wrapper.get<HTMLAnchorElement>('[data-nav-space="MAIN"] header a')
  expect(section.attributes('aria-keyshortcuts')).toContain('Alt+Shift+ArrowDown')
  section.element.focus()
  await section.trigger('keydown', moveDown)
  await flushPromises()
  expect(spaces()).toEqual(['NEXT', 'MAIN'])
  expect(document.activeElement).toBe(section.element)
  const first = wrapper.get<HTMLButtonElement>('[data-nav-session="first"]')
  expect(first.attributes('aria-keyshortcuts')).toContain('Alt+Shift+ArrowUp')
  first.element.focus()
  await first.trigger('keydown', moveDown)
  await flushPromises()
  expect(chats()).toEqual(['second', 'first'])
  expect(document.activeElement).toBe(first.element)
  expect(wrapper.emitted('open-session')).toBeUndefined()
  expect(wrapper.emitted('go')).toBeUndefined()
  expect(wrapper.get('[data-nav-node="space:MAIN"] .nav-row').text()).toContain('Release notes')
  store.accept(liveFrame([main]))
  await flushPromises()
  expect(spaces()).toEqual(['MAIN'])
  store.accept(liveFrame([main, next]))
  await flushPromises()
  expect(spaces()).toEqual(['NEXT', 'MAIN'])
  expect(chats()).toEqual(['second', 'first'])
  unmountRails()
  wrapper = mountRail('live')
  await wrapper.setProps({
    activeSession: 'first',
    currentSpace: { data_scope_id: SCOPE, space_key: 'MAIN' },
  })
  expect(spaces()).toEqual(['NEXT', 'MAIN'])
  expect(chats()).toEqual(['second', 'first'])
  expect(wrapper.get('[data-nav-session="first"]').attributes('aria-current')).toBe('page')
  await wrapper.get('[data-nav-session="second"]').trigger('keydown', moveDown)
  expect(chats()).toEqual(['first', 'second'])
  expect(wrapper.get('[data-nav-session="first"]').attributes('aria-current')).toBe('page')
  expect(localStorage.getItem('valkama-nav-order')).not.toMatch(/Release notes|first|second/u)
})

/** A space's conversations as the device remembers their fold. */
const node = (key: string) => `chats:${SCOPE}-${key}`

it('folds conversations to their number until the reader opens them, and remembers that', async () => {
  const store = useLiveWorkStore()
  const sessions = [liveSession('one'), liveSession('two')]
  store.accept(liveFrame(['MAIN', 'KEPT', 'SHUT'].map((key) => liveSpace(key, [], { sessions }))))
  // As written while every space started unfolded: a fold said so, and so could an opening.
  localStorage.setItem(
    'valkama-nav-open',
    JSON.stringify({ [node('KEPT')]: true, [node('SHUT')]: false }),
  )
  let wrapper = mountRail('live')
  const space = (key: string) => wrapper.get(`[data-nav-space="${key}"]`)
  const shown = (key: string) =>
    space(key)
      .findAll('[data-nav-session]')
      .map((row) => row.isVisible())
  expect(['MAIN', 'KEPT', 'SHUT'].map((key) => shown(key))).toEqual([
    [false, false],
    [true, true],
    [false, false],
  ])
  expect(space('MAIN').get('[data-nav-count]').text()).toBe('2')
  const fold = () => space('MAIN').get('header button')
  expect(fold().attributes('aria-description')).toBe('2 conversations')
  const name = () => space('MAIN').get('header a').attributes('aria-current')
  expect(name()).toBeUndefined()
  await wrapper.setProps({ activeSession: 'one' })
  expect(name()).toBe('location')
  await fold().trigger('click')
  expect(shown('MAIN')).toEqual([true, true])
  expect(name()).toBeUndefined()
  wrapper.unmount()
  wrapper = mountRail('live')
  expect(shown('MAIN')).toEqual([true, true])
})
