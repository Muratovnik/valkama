import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { liveFrame, liveRow, liveSession, liveSpace } from '../support/liveFrame.ts'
import { mountRail, spaceRow, unmountRails } from '../support/navRail.ts'

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  unmountRails()
  vi.unstubAllGlobals()
})

it('opens modified and middle presses on space and task links only inside the desktop app', async () => {
  const session = liveSession('chat-1')
  const { executor } = session
  const { wrapper } = mountRail({
    frame: liveFrame([
      liveSpace(
        'MAIN',
        [liveRow('MAIN-1', { executor, state: 'working' }), liveRow('MAIN-2', { state: 'held' })],
        { sessions: [session] },
      ),
    ]),
  })
  const links = [
    spaceRow(wrapper, 'MAIN').get('a'),
    wrapper.get('[data-nav-conversation="session:chat-1"] a'),
    wrapper.get('[data-nav-conversation="item:MAIN-2"] a'),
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
  const conversation = wrapper.get('[data-nav-conversation="session:chat-1"] button')
  await conversation.trigger('auxclick', { button: 1 })
  expect(wrapper.emitted('open-session')).toBeUndefined()
})
