import { createPinia, setActivePinia } from 'pinia'

import { afterEach, expect, it, vi } from 'vitest'

import { planningSpaceRoute } from '@/shared/api/planningTarget.ts'

import { liveFrame, liveRow, liveSession, liveSpace } from '../support/liveFrame.ts'
import { rail, unmountRails } from '../support/navRail.ts'

afterEach(() => {
  unmountRails()
  vi.unstubAllGlobals()
})

it('opens modified and middle presses on space and item links only inside the desktop app', async () => {
  setActivePinia(createPinia())
  const { executor } = liveSession('chat-1')
  const { wrapper } = rail(
    liveFrame([liveSpace('MAIN', [liveRow('MAIN-1', { executor, state: 'working' })])]),
  )
  const itemTarget = wrapper.props('liveTarget')
  await wrapper.setProps({
    liveTarget: (place) =>
      place.reference === null
        ? planningSpaceRoute({
            data_scope_id: '123e4567-e89b-42d3-a456-426614174000',
            space_key: place.key,
          })
        : (itemTarget?.(place) ?? null),
  })
  const links = [
    wrapper.get('.nav-tree-space-link'),
    wrapper.get('a.nav-row-link'),
    wrapper.get('[data-nav-space="MAIN"] header a'),
  ]
  for (const link of links) await link.trigger('click', { ctrlKey: true })
  expect(wrapper.emitted('go')).toBeUndefined()
  vi.stubGlobal('valkamaDesktop', {})
  for (const link of links) {
    await link.trigger('click', { shiftKey: true })
    await link.trigger('auxclick', { button: 1 })
    await link.trigger('auxclick', { button: 2 })
    const cancelled = new MouseEvent('click', { cancelable: true })
    cancelled.preventDefault()
    link.element.dispatchEvent(cancelled)
  }
  expect(wrapper.emitted('go')).toHaveLength(links.length * 2)
  await wrapper.get('[data-nav-session]').trigger('auxclick', { button: 1 })
  expect(wrapper.emitted('open-session')).toBeUndefined()
})
