/**
 * Where a press on a conversation goes on: the panel that opens a session in its client outlives
 * the row it came from and gives focus back; and the list itself, open over the page from the
 * folded rail and from a phone's top bar, where a press closes it.
 */
import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { liveFrame, liveRow, liveSession, liveSpace } from '../support/liveFrame.ts'
import { drawn, foldRail, menuEntries, mountRail, row, unmountRails } from '../support/navRail.ts'
import {
  answerPlans,
  buttonNamed,
  FOLDER_LINK,
  opened,
  plan,
  resetOutsideWorld,
  restoreOutsideWorld,
  SESSION,
  SESSION_LINK,
  vscode,
  windowSteps,
} from '../support/openActionHarness.ts'

const NAMED = { title: 'Compare two exports', state: 'working' } as const
const frame = (sessions = [liveSession(SESSION, NAMED)]) =>
  liveFrame([liveSpace('MAIN', [], { sessions })])

beforeEach(resetOutsideWorld)
afterEach(() => {
  unmountRails()
  restoreOutsideWorld()
})

async function openInClient() {
  const { menu } = row(NAMED.title)
  menu?.focus()
  menu?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  await flushPromises()
  menuEntries()[0]?.click()
  await flushPromises()
  return menu
}

describe('the panel that opens a conversation in its client', () => {
  it('opens at once where one step is enough, through the session’s own plan', async () => {
    const reads = answerPlans(plan(vscode, { ...vscode, source: 'recorded' }, windowSteps.slice(1)))
    mountRail({ frame: frame() })
    await openInClient()
    expect(reads.mock.calls.map(String).some((url) => url.includes(`session=${SESSION}`))).toBe(
      true,
    )
    expect(opened.mock.calls.map(([link]) => link)).toEqual([SESSION_LINK])
  })

  it.each([
    ['its row stays', frame(), true],
    ['the frame drops its row', frame([]), false],
  ])('stays usable after a refresh and gives focus back: %s', async (_, next, stays) => {
    answerPlans(plan(vscode, { ...vscode, source: 'recorded' }, windowSteps))
    const { store, wrapper } = mountRail({ frame: frame() })
    const menu = await openInClient()
    const first = buttonNamed('Open the project window in VS Code')
    store.accept(next)
    await flushPromises()
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(NAMED.title)
    first.click()
    await flushPromises()
    buttonNamed('Open the session in VS Code').click()
    await flushPromises()
    expect(opened.mock.calls.map(([link]) => link)).toEqual([FOLDER_LINK, SESSION_LINK])
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    const heading = wrapper.get('[data-nav-conversations] button[aria-expanded]').element
    expect(document.activeElement).toBe(stays ? menu : heading)
  })
})

const busy = () =>
  liveFrame([
    liveSpace(
      'MAIN',
      [
        liveRow('MAIN-1', { state: 'held', title: 'Name the form' }),
        liveRow('MAIN-2', { state: 'working', title: 'Export the answers' }),
      ],
      { sessions: [liveSession(SESSION, NAMED)] },
    ),
  ])

describe('the list over the page', () => {
  it.each([
    ['the folded rail', 1280, foldRail],
    ['a phone’s top bar', 390, () => {}],
  ])('opens from %s with how many are at work, and a press closes it', async (_, width, start) => {
    vi.stubGlobal('innerWidth', width)
    start()
    const { store, wrapper } = mountRail({ frame: busy() })
    const button = () => wrapper.get('button[aria-haspopup="dialog"]')
    expect(button().attributes('aria-label')).toBe('Conversations, 2 at work')
    expect(button().text()).toContain('2')
    await button().trigger('click')
    await flushPromises()
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Conversations')
    expect(drawn().toSorted()).toEqual([
      'Compare two exports',
      'Export the answers',
      'Name the form',
    ])
    row(NAMED.title).link.click()
    await flushPromises()
    expect(wrapper.emitted('open-session')).toEqual([
      [{ session_id: SESSION, client: 'claude' }, NAMED.title, 'MAIN'],
    ])
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    store.disconnect()
    await flushPromises()
    expect(button().attributes('aria-label')).toBe('Conversations, Activity unavailable')
  })
})
