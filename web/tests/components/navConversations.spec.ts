/**
 * The conversations of the left panel under the hand: how many stand in sight, what a row shows
 * and where its presses lead, the menu of the rest, the search, the wait for names, the sign of an
 * answer nobody has opened, and a row the frame no longer has. Which conversations there are, in
 * what order and in what words is `tests/conversations.test.ts`.
 */
import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { LiveFrame } from '@/shared/api/liveFrameModel.ts'
import { planningTargetRoute } from '@/shared/api/planningTarget.ts'
import { recordSeenConversation } from '@/shared/api/turnResultApi.ts'
import { MINUTE_MS } from '@/shared/lib/useMinuteClock.ts'
import { FADING_MS } from '@/shared/stores/liveWorkStore.ts'
import { tooltipOf } from '@/shared/ui/tooltipAnchors.ts'

import { waitSeen } from '../fixtures/waits.ts'
import { deferred } from '../fixtures/workItem.ts'
import { liveFrame, liveRow, liveSession, liveSpace } from '../support/liveFrame.ts'
import {
  drawn,
  menuEntries,
  menuWords,
  mountRail,
  row,
  spaceRef,
  unmountRails,
} from '../support/navRail.ts'
import type { Rail } from '../support/navRail.ts'
import { resetOutsideWorld, restoreOutsideWorld } from '../support/openActionHarness.ts'
import { namedSession, sessionNamesAnswer } from '../support/sessionNames.ts'

vi.mock('@/shared/api/turnResultApi.ts', () => ({ recordSeenConversation: vi.fn(async () => {}) }))

const NOW = Date.parse('2026-11-10T12:00:00Z')
const MINUTE = 60_000
const ago = (minutes: number) => new Date(NOW - minutes * MINUTE).toISOString()
const ID = (tail: string) => `00000000-0000-4000-8000-00000000${tail}`
const one = (tail: string, title: string, extra = {}) => liveSession(ID(tail), { title, ...extra })
const by = (tail: string) => ({ executor: liveSession(ID(tail)).executor })
const frameOf = (
  sessions: ReturnType<typeof liveSession>[],
  turns: LiveFrame['turns'] = {},
  rows: ReturnType<typeof liveRow>[] = [],
): LiveFrame => ({ ...liveFrame([liveSpace('MAIN', rows, { sessions })]), turns })
const answered = (minutes: number) => ({ state: 'waiting' as const, since: ago(minutes) })
const card = (reference: string) =>
  planningTargetRoute({ space_ref: spaceRef('MAIN'), reference, writable: true })

const section = (wrapper: Rail) => wrapper.get('[data-nav-conversations]')
const button = (wrapper: Rail, name: string) => wrapper.get(`button[aria-label="${name}"]`)
async function openMenu(name: string) {
  const { menu } = row(name)
  menu?.focus()
  menu?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  await flushPromises()
}
const choose = async (words: string) => {
  menuEntries()
    .find((entry) => entry.textContent?.trim() === words)
    ?.click()
  await flushPromises()
}

const pinnedTask = (pinned: boolean) =>
  liveRow('MAIN-1', { ...by('0001'), pinned, state: 'working', title: 'Export the answers' })
const pinnedFrame = (pinned: boolean) =>
  frameOf([one('0001', 'Quarterly report')], {}, [
    pinnedTask(pinned),
    liveRow('MAIN-2', { ...by('0001'), state: 'held', title: 'Name the form' }),
  ])
const answeredFrame = (minutes: number) =>
  frameOf([one('0001', 'Quarterly report')], { [ID('0001')]: answered(minutes) })
const lone = (title: string, reference: string, minutes: number) =>
  liveRow(reference, { state: 'working', since: ago(minutes), title })
const signOf = (name: string) => row(name).sign
const currentOf = (...names: string[]) =>
  names.map((name) => row(name).link.getAttribute('aria-current'))

beforeEach(() => {
  resetOutsideWorld()
  vi.mocked(recordSeenConversation).mockClear()
  vi.useFakeTimers({ now: NOW, toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout'] })
})

afterEach(() => {
  unmountRails()
  vi.useRealTimers()
  restoreOutsideWorld()
})

describe('how many stand in sight', () => {
  const twelve = Array.from({ length: 12 }, (_, index) =>
    one(String(index + 1).padStart(4, '0'), `Topic ${index + 1}`),
  )
  const turns = Object.fromEntries(
    twelve.map(({ session }, index) => [session, answered(index + 1)]),
  )

  it('shows the first ten and the one on show, and the rest behind «more»', async () => {
    const { set, wrapper } = mountRail({ frame: frameOf(twelve, turns) })
    const ten = twelve.slice(0, 10).map(({ title }) => title)
    expect(drawn()).toEqual(ten)
    const more = section(wrapper).get('button.nav-more')
    expect(more.text()).toBe('2 more')
    set({ activeSession: ID('0012') })
    await flushPromises()
    expect(drawn()).toEqual([...ten, 'Topic 12'])
    expect(more.text()).toBe('1 more')
    await more.trigger('click')
    expect(drawn()).toEqual(twelve.map(({ title }) => title))
    expect(more.text()).toBe('Show fewer')
    expect(more.attributes('aria-expanded')).toBe('true')
  })

  it('finds one behind «more» by its task, clears on Escape and gives focus back', async () => {
    const task = liveRow('MAIN-31', { ...by('0012'), state: 'held', title: 'Export the answers' })
    const { wrapper } = mountRail({ frame: frameOf(twelve, turns, [task]) })
    const trigger = button(wrapper, 'Find a conversation or its task')
    await trigger.trigger('click')
    await flushPromises()
    const search = section(wrapper).get('input[type="search"]')
    expect(document.activeElement).toBe(search.element)
    await search.setValue('main-31')
    expect(drawn()).toEqual(['Topic 12'])
    await search.setValue('payroll')
    expect(drawn()).toEqual([])
    expect(section(wrapper).get('p[role="status"]').text()).toBe('No matches')
    await search.trigger('keydown', { key: 'Escape' })
    expect(drawn()).toHaveLength(10)
    await search.trigger('keydown', { key: 'Escape' })
    await flushPromises()
    expect(search.isVisible()).toBe(false)
    expect(document.activeElement).toBe(trigger.element)
  })
})

describe('a row', () => {
  const tasks = [
    liveRow('MAIN-1', { ...by('0001'), state: 'working', title: 'Export the answers' }),
    liveRow('MAIN-2', { ...by('0001'), state: 'held', title: 'Name the form' }),
  ]
  const working = { state: 'working' as const, since: ago(5) }
  const frame = () =>
    frameOf([one('0001', 'Quarterly report', { agents: 2 })], { [ID('0001')]: working }, tasks)

  it('shows the sign, how long, the first task with how many more, and the agents', async () => {
    const intervals = vi.spyOn(globalThis, 'setInterval')
    mountRail({ frame: frame() })
    const quarterly = row('Quarterly report')
    expect(quarterly.sign?.classList).toContain('session-sign-working')
    expect(quarterly.line).toEqual(['5\u{A0}min', 'MAIN-1', '+1', '2'])
    expect(quarterly.link.getAttribute('aria-description')).toBe(
      'working 5\u{A0}min, 2 agents, MAIN-1 Export the answers, MAIN-2 Name the form',
    )
    expect(intervals.mock.calls.filter(([, every]) => every === MINUTE_MS)).toHaveLength(1)
    vi.advanceTimersByTime(MINUTE_MS)
    await flushPromises()
    expect(row('Quarterly report').line[0]).toBe('6\u{A0}min')
  })

  it('says a cut name whole, and every task by its name on the number of the first', () => {
    mountRail({ frame: frame() })
    const { link, task } = row('Quarterly report')
    const title = link.querySelector('[data-part="title"]')
    expect(title && tooltipOf(title)).toMatchObject({ clipped: true, text: 'Quarterly report' })
    expect(task && tooltipOf(task)?.text).toBe('MAIN-1 Export the answers\nMAIN-2 Name the form')
  })

  it('opens the conversation by its name and the task by its number', async () => {
    const { wrapper } = mountRail({ frame: frame() })
    row('Quarterly report').link.click()
    expect(wrapper.emitted('open-session')).toEqual([
      [{ session_id: ID('0001'), client: 'claude' }, 'Quarterly report', 'MAIN'],
    ])
    expect(wrapper.emitted('go')).toBeUndefined()
    row('Quarterly report').task?.click()
    expect(wrapper.emitted('go')).toEqual([[card('MAIN-1')]])
  })

  it('is the current page while its conversation is, and a task on its own while its card is', async () => {
    const lone = liveRow('MAIN-9', { state: 'held', title: 'Decide the route' })
    const { set } = mountRail({
      frame: frameOf([one('0001', 'Quarterly report')], {}, [lone]),
      activeSession: ID('0001'),
    })
    expect(currentOf('Quarterly report', 'Decide the route')).toEqual(['page', null])
    set({ activeSession: null, liveShown: { key: 'MAIN', reference: 'MAIN-9' } })
    await flushPromises()
    expect(currentOf('Quarterly report', 'Decide the route')).toEqual([null, 'page'])
  })

  it('leads a task no session is behind to its card', () => {
    const lone = liveRow('MAIN-9', { state: 'held', title: 'Decide the route' })
    const { wrapper } = mountRail({ frame: frameOf([], {}, [lone]) })
    const { link } = row('Decide the route')
    expect(link.tagName).toBe('A')
    link.click()
    expect(wrapper.emitted('go')).toEqual([[card('MAIN-9')]])
    expect(wrapper.emitted('open-session')).toBeUndefined()
  })
})

describe('the menu of a row', () => {
  // The menu's own library opens and closes it on the page's timers.
  beforeEach(() => {
    vi.useRealTimers()
  })

  it('holds the client, the pin and every task, and a task opens its card', async () => {
    const { wrapper } = mountRail({ frame: pinnedFrame(false) })
    await openMenu('Quarterly report')
    expect(menuWords()).toEqual([
      'Open in Claude Code',
      'Pin to the top',
      'MAIN-1 Export the answers',
      'MAIN-2 Name the form',
    ])
    await choose('MAIN-2 Name the form')
    expect(wrapper.emitted('go')).toEqual([[card('MAIN-2')]])
  })

  it('pins the task it works on through the store and draws the frame that answers', async () => {
    const { store } = mountRail({ frame: pinnedFrame(false) })
    const pin = vi
      .spyOn(store, 'pin')
      .mockImplementation(async (_reference, on) => store.accept(pinnedFrame(on)))
    await openMenu('Quarterly report')
    await choose('Pin to the top')
    expect(pin).toHaveBeenLastCalledWith('MAIN-1', true)
    expect(row('Quarterly report').link.getAttribute('aria-description')).toContain('pinned')
    await openMenu('Quarterly report')
    await choose('Unpin')
    expect(pin).toHaveBeenLastCalledWith('MAIN-1', false)
  })

  it('offers no pin to a conversation on no task, since the server pins tasks', async () => {
    mountRail({ frame: frameOf([one('0001', 'Quarterly report')]) })
    await openMenu('Quarterly report')
    expect(menuWords()).toEqual(['Open in Claude Code'])
  })
})

describe('an answer nobody has opened', () => {
  it('keeps its sign until the conversation is opened, which the section and the next page hear', async () => {
    const { store } = mountRail({ frame: answeredFrame(9) })
    expect(signOf('Quarterly report')).not.toBeNull()
    expect(row('Quarterly report').line).toEqual(['answered', '9\u{A0}min', 'MAIN space'])
    row('Quarterly report').link.click()
    await flushPromises()
    expect(signOf('Quarterly report')).toBeNull()
    expect(row('Quarterly report').line).toEqual(['9\u{A0}min', 'MAIN space'])
    expect(localStorage.getItem('valkama-nav-seen')).not.toContain(ID('0001'))
    expect(recordSeenConversation).toHaveBeenCalledExactlyOnceWith(ID('0001'), ago(9))
    unmountRails()
    mountRail({ frame: answeredFrame(9) })
    expect(signOf('Quarterly report')).toBeNull()
    store.accept(answeredFrame(1))
    await flushPromises()
    expect(signOf('Quarterly report')).not.toBeNull()
  })

  it('is read as it comes while its conversation is in sight', async () => {
    const { store } = mountRail({ frame: answeredFrame(9), activeSession: ID('0001') })
    await flushPromises()
    expect(signOf('Quarterly report')).toBeNull()
    store.accept(answeredFrame(1))
    await flushPromises()
    expect(signOf('Quarterly report')).toBeNull()
    expect(vi.mocked(recordSeenConversation).mock.calls).toEqual([
      [ID('0001'), ago(9)],
      [ID('0001'), ago(1)],
    ])
  })
})

describe('what is not known yet', () => {
  it('waits for the first frame, then says that nothing is at work', async () => {
    const { store, wrapper } = mountRail()
    expect(section(wrapper).find('p[role="status"]').exists()).toBe(false)
    expect(waitSeen(section(wrapper))).toBe(false)
    await vi.advanceTimersByTimeAsync(500)
    expect(waitSeen(section(wrapper))).toBe(true)
    store.accept(liveFrame([]))
    await flushPromises()
    await vi.advanceTimersByTimeAsync(1000)
    expect(section(wrapper).get('p[role="status"]').text()).toBe('No conversations at work')
  })

  it('draws the list once the names are known, so none changes under the eye', async () => {
    const untitled = liveSession(ID('0077'), { title: null, folder: 'example-folder' })
    const names = deferred<Response>()
    vi.stubGlobal('fetch', () => names.promise)
    mountRail({ frame: frameOf([one('0001', 'Quarterly report'), untitled]) })
    await flushPromises()
    expect(drawn()).toEqual([])
    names.resolve(sessionNamesAnswer([namedSession(ID('0077'), { title: 'Payroll check' })]))
    await vi.waitFor(() => expect(drawn()).toHaveLength(2))
    expect(drawn().toSorted()).toEqual(['Payroll check', 'Quarterly report'])
  })

  it('draws the list after half a second, with an outline for a name still being read', async () => {
    const untitled = liveSession(ID('0078'), { title: null, folder: 'example-folder' })
    const names = deferred<Response>()
    vi.stubGlobal('fetch', () => names.promise)
    const { wrapper } = mountRail({
      frame: frameOf([one('0001', 'Quarterly report'), untitled]),
    })
    const awaited = () =>
      new Map(
        section(wrapper)
          .findAll('[data-part="awaited-name"]')
          .map((name) => [name.text(), name.attributes('data-waiting')]),
      )
    await flushPromises()
    expect(drawn()).toEqual([])
    await vi.advanceTimersByTimeAsync(500)
    expect(awaited()).toEqual(
      new Map([
        ['Quarterly report', undefined],
        ['example-folder', 'true'],
      ]),
    )
    names.reject(new Error('offline'))
    await vi.waitFor(() => expect([...awaited().values()].filter(Boolean)).toEqual([]))
    expect(drawn()).toContain('example-folder')
  })

  it('says that the conversations could not be read, not that there are none', async () => {
    const { store, wrapper } = mountRail()
    store.disconnect()
    await flushPromises()
    expect(section(wrapper).get('p[role="status"]').text()).toBe('Conversations could not be read')
    store.accept(liveFrame([]))
    await flushPromises()
    expect(section(wrapper).get('p[role="status"]').text()).toBe('No conversations at work')
  })

  it('claims nothing current while the connection is lost, and says it again after', async () => {
    const busy = frameOf([one('0001', 'Quarterly report', { state: 'working' })])
    const { store } = mountRail({ frame: busy })
    const said = () => row('Quarterly report').link.getAttribute('aria-description')
    expect(said()).toContain('working')
    store.disconnect()
    await flushPromises()
    expect(said()).toContain('Activity unavailable')
    expect(row('Quarterly report').sign).toBeNull()
    store.accept(busy)
    await flushPromises()
    expect(said()).toContain('working')
  })
})

describe('a row the frame no longer has', () => {
  const before = frameOf([], {}, [lone('Keep', 'MAIN-3', 1), lone('Leave', 'MAIN-5', 2)])
  const after = frameOf([], {}, [lone('Keep', 'MAIN-3', 1)])

  it('stays where it is for twenty seconds, saying the work ended, then goes', async () => {
    const { store } = mountRail({ frame: before })
    expect(row('Leave').sign).not.toBeNull()
    store.accept(after)
    await flushPromises()
    expect(row('Leave').line).toEqual(['work ended', 'MAIN-5'])
    expect(row('Leave').sign).toBeNull()
    await vi.advanceTimersByTimeAsync(FADING_MS - 1)
    expect(drawn()).toContain('Leave')
    await vi.advanceTimersByTimeAsync(1)
    expect(drawn()).toEqual(['Keep'])
  })

  it('does not leave from under the pointer or the focus', async () => {
    const { store } = mountRail({ frame: before })
    store.accept(after)
    await flushPromises()
    const { element, link } = row('Leave')
    element.dispatchEvent(new Event('pointerenter'))
    await vi.advanceTimersByTimeAsync(FADING_MS * 2)
    // Focus moves in while the pointer is still there, and the pointer leaves first.
    link.focus()
    element.dispatchEvent(new Event('pointerleave'))
    await flushPromises()
    expect(drawn()).toContain('Leave')
    link.blur()
    await flushPromises()
    expect(drawn()).toEqual(['Keep'])
  })
})
