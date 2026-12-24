/**
 * A row of the rail's list in words and under the hand: the second line that says what the
 * session is doing and how long, moved on by one clock for the whole list; the sentence its
 * name says and the short lines its hint shows; a session's own row, named and opened from the row; «Open
 * session» at the end of an item's row where a session stands behind it; and the panel a
 * press goes on in, which outlives the row it came from.
 */
import { createPinia, setActivePinia } from 'pinia'

import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { MINUTE_MS } from '@/shared/lib/useMinuteClock.ts'
import { FADING_MS } from '@/shared/stores/liveWorkStore.ts'
import { tooltipOf } from '@/shared/ui/tooltipAnchors.ts'

import { liveFrame, liveRow, liveSession, liveSpace } from '../support/liveFrame.ts'
import { detailOf, drawn, hintOf, rail, row, shellRail, unmountRails } from '../support/navRail.ts'
import type { Rail } from '../support/navRail.ts'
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

const NOW = Date.parse('2026-11-10T12:00:00Z')
/** An ISO time this many milliseconds before the clock's now. */
const ago = (milliseconds: number) => new Date(NOW - milliseconds).toISOString()
const MINUTE = 60_000
/** A row that has waited since `since`, all of one age by its last change. */
const waitingSince = (reference: string, since: string | null) =>
  liveRow(reference, { state: 'waiting', since, updated_at: '2026-11-10T00:00:00Z' })

beforeEach(() => {
  setActivePinia(createPinia())
  resetOutsideWorld()
  vi.useFakeTimers({ now: NOW, toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout'] })
})

afterEach(() => {
  unmountRails()
  vi.useRealTimers()
  restoreOutsideWorld()
})

/** One space whose rows a test names, and its sessions on no item. */
const space = (
  rows: ReturnType<typeof liveRow>[],
  sessions: ReturnType<typeof liveSession>[] = [],
) => liveFrame([liveSpace('MAIN', rows, { sessions })])

const GOAL = liveRow('MAIN-4', { kind: 'goal', title: 'Structured answers' })
const states = () =>
  space(
    [
      GOAL,
      liveRow('MAIN-1', { state: 'working', parent: 'MAIN-4', since: ago(5 * MINUTE) }),
      liveRow('MAIN-2', { state: 'waiting', asks: true, since: ago(3 * MINUTE) }),
      liveRow('MAIN-3', { state: 'waiting', since: ago(2 * 60 * MINUTE), agents: 2 }),
    ],
    [
      liveSession('00000000-0000-4000-8000-000000000001', {
        title: 'Compare two exports',
        folder: 'example-project',
        state: 'working',
        since: ago(25 * MINUTE),
      }),
    ],
  )

it('offers a new pin while a formerly pinned item fades under the pointer', async () => {
  const { store, wrapper } = rail(space([liveRow('MAIN-1', { pinned: true, is_terminal: true })]))
  const pin = vi.spyOn(store, 'pin').mockResolvedValue(undefined)
  const button = () => wrapper.get('.nav-row-pin')
  expect(button().attributes('aria-label')).toBe(
    'Pinned to the live queue: press to remove the pin',
  )
  row(wrapper, 'MAIN-1').dispatchEvent(new Event('pointerenter'))
  store.accept(liveFrame([]))
  vi.advanceTimersByTime(FADING_MS)
  await flushPromises()
  expect(button().attributes('aria-label')).toBe('Pin to the live queue')
  await button().trigger('click')
  expect(pin).toHaveBeenCalledExactlyOnceWith('MAIN-1', true)
  row(wrapper, 'MAIN-1').dispatchEvent(new Event('pointerleave'))
  await flushPromises()
  expect(drawn(wrapper)).toEqual([])
})

describe('the second line', () => {
  it('says the number, each state in Russian, how long, and the goal after a dot', () => {
    const { wrapper } = rail(states(), 'ru')
    expect(
      ['MAIN-1', 'MAIN-2', 'MAIN-3', 'Compare two exports'].map((name) =>
        detailOf(row(wrapper, name)),
      ),
    ).toEqual([
      '1 · работает · 5\u{A0}мин · Structured answers',
      '2 · нужно участие · 3\u{A0}мин',
      '3 · нет признаков работы · 2\u{A0}ч',
      'работает · 25\u{A0}мин',
    ])
    // The agents stand on the same line, beside the time.
    expect(row(wrapper, 'MAIN-3').querySelector('.nav-row-detail .nav-row-meta')?.textContent).toBe(
      '2',
    )
    // The goal leaves the first line of a row with two: the row says it once, on its second.
    const first = row(wrapper, 'MAIN-1')
    expect(first.textContent.split('Structured answers')).toHaveLength(2)
    expect(first.querySelector('.nav-row-goal')).toBeNull()
    // An item's row has its number, which a session's row has not (below).
    expect(first.querySelector('.nav-row-number')?.textContent).toContain('1')
  })

  it('keeps destinations on a dropped connection but retires their current activity', async () => {
    const { wrapper, store } = rail(states())
    const session = row(wrapper, 'Compare two exports')
    const item = row(wrapper, 'MAIN-1')
    const identity = () =>
      item.querySelector('a.nav-row-link')?.getAttribute('aria-label')?.split(':')[0]
    const before = identity()
    expect(before).toMatch(/^MAIN-1 .+/u)
    const link = session.querySelector('button')
    expect(link?.getAttribute('aria-description')).toBe('Claude Code')
    expect(link?.getAttribute('aria-label')).toContain('working')
    expect(session.querySelector('.session-sign-working')).not.toBeNull()
    store.disconnect()
    await flushPromises()
    expect(link?.isConnected).toBe(true)
    expect(link?.getAttribute('aria-label')).toContain('Activity unavailable')
    expect(session.querySelector('.session-sign-working')).toBeNull()
    expect(row(wrapper, 'MAIN-1')).toBe(item)
    expect(identity()).toBe(before)
    expect(detailOf(row(wrapper, 'MAIN-1'))).toBe('1 · Activity unavailable')
    store.accept(states())
    await flushPromises()
    expect(session.querySelector('.session-sign-working')).not.toBeNull()
    expect(identity()).toBe(before)
  })

  it('says each state in English', () => {
    const { wrapper } = rail(states())
    expect(
      ['MAIN-1', 'MAIN-2', 'MAIN-3', 'Compare two exports'].map((name) =>
        detailOf(row(wrapper, name)),
      ),
    ).toEqual([
      '1 · working · 5\u{A0}min · Structured answers',
      '2 · needs input · 3\u{A0}min',
      '3 · no activity seen · 2\u{A0}h',
      'working · 25\u{A0}min',
    ])
  })

  it('counts the largest unit of days, hours or minutes, and nothing under a minute', () => {
    const { wrapper } = rail(
      space([
        waitingSince('MAIN-1', ago(59_000)),
        waitingSince('MAIN-2', ago(60_000)),
        waitingSince('MAIN-3', ago(59 * MINUTE)),
        waitingSince('MAIN-4', ago(60 * MINUTE)),
        waitingSince('MAIN-5', ago(995 * 60 * MINUTE)),
        waitingSince('MAIN-6', null),
      ]),
      'ru',
    )
    expect(drawn(wrapper).map((name) => detailOf(row(wrapper, String(name))))).toEqual([
      '1 · нет признаков работы',
      '2 · нет признаков работы · 1\u{A0}мин',
      '3 · нет признаков работы · 59\u{A0}мин',
      '4 · нет признаков работы · 1\u{A0}ч',
      '5 · нет признаков работы · 41\u{A0}дн.',
      '6 · нет признаков работы',
    ])
  })

  it('moves on once a minute from one clock for the whole list, in words only', async () => {
    const interval = vi.spyOn(globalThis, 'setInterval')
    const rows = Array.from({ length: 12 }, (_, at) =>
      liveRow(`MAIN-${at + 1}`, {
        state: 'working',
        since: ago(59_000 + at * MINUTE),
        updated_at: `2026-11-10T0${at % 10}:00:00Z`,
      }),
    )
    const { wrapper } = rail(space(rows))
    expect(interval.mock.calls.filter(([, ms]) => ms === MINUTE_MS)).toHaveLength(1)
    const before = drawn(wrapper)
    const elements = before.map((name) => row(wrapper, String(name)))
    expect(detailOf(elements[before.indexOf('MAIN-1')])).toBe('1 · working')

    await vi.advanceTimersByTimeAsync(MINUTE_MS)
    expect(detailOf(row(wrapper, 'MAIN-1'))).toBe('1 · working · 1\u{A0}min')
    expect(detailOf(row(wrapper, 'MAIN-12'))).toBe('12 · working · 12\u{A0}min')
    // The same rows in the same order, each the same element: only their words moved.
    expect(drawn(wrapper)).toEqual(before)
    expect(before.map((name) => row(wrapper, String(name)))).toEqual(elements)
  })
})

describe('the sentence a row says', () => {
  it('says what it is, where it belongs, the state with what it means, how long and the agents', () => {
    const { wrapper } = rail(states())
    const named = (name: string) =>
      row(wrapper, name).querySelector('.nav-row-link')?.getAttribute('aria-label')
    expect(named('MAIN-2')).toBe(
      'MAIN-2 Work MAIN-2: needs input for 3\u{A0}min — a request interrupted the turn',
    )
    expect(named('MAIN-3')).toBe('MAIN-3 Work MAIN-3: no activity seen for 2\u{A0}h, 2 agents')
    expect(named('MAIN-1')).toBe(
      'MAIN-1 Work MAIN-1, part of Structured answers: working for 5\u{A0}min',
    )
    expect(named('Compare two exports')).toBe(
      'Session “Compare two exports” in example-project: working for 25\u{A0}min',
    )
  })

  it('says a row’s meaning in Russian, and how long as a sentence does, not as its second line', () => {
    const waiting = liveSession(SESSION, {
      title: 'Compare two exports',
      folder: '',
      since: ago(2 * 60 * MINUTE),
    })
    const { wrapper } = rail(space([liveRow('MAIN-8', { state: 'held' })], [waiting]), 'ru')
    expect(row(wrapper, 'MAIN-8').querySelector('.nav-row-link')?.getAttribute('aria-label')).toBe(
      'MAIN-8 Work MAIN-8: у сессии — сессия активна, по этой задаче нет признаков работы',
    )
    const session = row(wrapper, 'Compare two exports')
    expect(detailOf(session)).toBe('нет признаков работы · 2\u{A0}ч')
    expect(session.querySelector('.nav-row-link')?.getAttribute('aria-label')).toBe(
      'Сессия «Compare two exports»: нет признаков работы уже 2\u{A0}ч',
    )
  })
})

describe('the hint a row shows', () => {
  it('says a two-line row nothing: its state, how long and goal are on its line under the title', () => {
    const { wrapper } = rail(states())
    for (const name of ['MAIN-1', 'MAIN-2', 'MAIN-3', 'Compare two exports'])
      expect(tooltipOf(row(wrapper, name))).toBeUndefined()
  })

  it('names a cut title on its own hint, which says it only while the title is cut', () => {
    const { wrapper } = rail(states())
    const title = row(wrapper, 'MAIN-1').querySelector('.nav-row-title')
    expect(title && tooltipOf(title)).toMatchObject({ clipped: true, text: 'Work MAIN-1' })
  })

  it('says a two-line row’s second line whole on its own hint, which says it only while cut', () => {
    const { wrapper } = rail(states())
    const hint = (name: string) => {
      const detail = row(wrapper, name).querySelector('.nav-row-detail')
      return detail && tooltipOf(detail)
    }
    expect(hint('MAIN-1')).toMatchObject({
      clipped: true,
      text: '1 · working · 5\u{A0}min · Structured answers',
    })
    expect(hint('MAIN-3')).toMatchObject({ text: '3 · no activity seen · 2\u{A0}h · 2 agents' })
  })

  it('says a one-line row’s state in Russian, which the row does not draw', () => {
    const waiting = liveSession(SESSION, {
      title: 'Compare two exports',
      folder: '',
      since: ago(2 * 60 * MINUTE),
    })
    const { wrapper } = rail(space([liveRow('MAIN-8', { state: 'held' })], [waiting]), 'ru')
    expect(hintOf(row(wrapper, 'MAIN-8'))).toBe('у сессии')
    expect(tooltipOf(row(wrapper, 'Compare two exports'))).toBeUndefined()
  })
})

const ID = (tail: string) => `00000000-0000-4000-8000-00000000${tail}`

describe('a session’s row', () => {
  it('is named by its title, else its folder, else as a session with no name', () => {
    const { wrapper } = rail(
      space(
        [],
        [
          liveSession(ID('0001'), { title: 'Compare two exports', since: ago(MINUTE) }),
          liveSession(ID('0002'), { title: null, folder: 'tools', since: ago(2 * MINUTE) }),
          liveSession(ID('0003'), { title: null, folder: '', since: ago(3 * MINUTE) }),
        ],
      ),
      'ru',
    )
    expect(drawn(wrapper)).toEqual(['Compare two exports', 'tools', 'Сессия без названия'])
    // A session named by its folder does not say the folder twice.
    expect(detailOf(row(wrapper, 'tools'))).toBe('нет признаков работы · 2\u{A0}мин')
    // The client's glyph stands among the row's actions, and the row has no card or pin.
    const session = row(wrapper, 'tools')
    expect(session.querySelector('.nav-row-actions .nav-row-glyph')).not.toBeNull()
    // No number, which an item's row carries (the first test above).
    expect(session.querySelector('.nav-row-number')).toBeNull()
    expect(session.querySelector('a')).toBeNull()
    expect(session.querySelector('.nav-row-pin, .nav-row-open')).toBeNull()
  })

  it('opens its session on a press, through the session’s own plan', async () => {
    const reads = answerPlans(plan(vscode, { ...vscode, source: 'recorded' }, windowSteps.slice(1)))
    const { wrapper } = rail(space([], [liveSession(SESSION, { title: 'Compare two exports' })]))
    row(wrapper, 'Compare two exports').querySelector<HTMLElement>('button.nav-row-link')?.click()
    await flushPromises()
    const asked = reads.mock.calls.map(String)
    expect(
      asked.some((url) => url.includes('/api/open-plan') && url.includes(`session=${SESSION}`)),
    ).toBe(true)
    expect(opened.mock.calls.map(([link]) => link)).toEqual([SESSION_LINK])
  })

  it('leaves at once when the frame drops it: it does not fade as an item does', async () => {
    const { store, wrapper } = rail(
      space(
        [liveRow('MAIN-3', { state: 'working' })],
        [liveSession(ID('0001'), { title: 'Gone' })],
      ),
    )
    store.accept(space([]))
    await flushPromises()
    expect(drawn(wrapper)).toEqual(['MAIN-3'])
    expect(row(wrapper, 'MAIN-3').classList).toContain('muted')
  })
})

const executor = {
  ...vscode,
  session: SESSION,
  agent: null,
  family: 'claude',
  state: 'live',
} as const

describe('«Open session» on an item’s row', () => {
  it('stands only where a session is behind the item, named by the item', () => {
    const { wrapper } = rail(
      space([
        liveRow('MAIN-1', { state: 'working', executor }),
        liveRow('MAIN-2', { state: 'working', executor: null }),
      ]),
      'ru',
    )
    const control = row(wrapper, 'MAIN-1').querySelector('.nav-row-open')
    expect(control?.getAttribute('aria-label')).toBe('Открыть сессию MAIN-1 Work MAIN-1')
    expect(control?.getAttribute('aria-description')).toBe('Claude Code')
    expect(row(wrapper, 'MAIN-2').querySelector('.nav-row-open')).toBeNull()
  })

  it('is reached by the keyboard between the row and its pin, and opens the row’s session', async () => {
    const reads = answerPlans(plan(vscode, { ...vscode, source: 'recorded' }, windowSteps.slice(1)))
    const { wrapper } = rail(space([liveRow('MAIN-1', { state: 'working', executor })]))
    const order = [...row(wrapper, 'MAIN-1').querySelectorAll('a, button')].map(
      (control) => control.className.split(' ')[0],
    )
    expect(order).toEqual(['nav-row-link', 'nav-row-open', 'nav-row-pin'])
    row(wrapper, 'MAIN-1').querySelector<HTMLElement>('.nav-row-open')?.click()
    await flushPromises()
    expect(reads.mock.calls.some((call) => String(call).includes(`session=${SESSION}`))).toBe(true)
    expect(opened.mock.calls.map(([link]) => link)).toEqual([SESSION_LINK])
  })
})

/** The fold on «Live queue», the head of the list the panel's row stood in. */
const workFold = () => document.querySelector<HTMLElement>('.nav-entry-fold')

describe('the panel a press on a session goes on in', () => {
  const NAMED = { title: 'Compare two exports', state: 'working' } as const
  const fromSession = {
    frame: () => space([], [liveSession(SESSION, NAMED)]),
    press: (wrapper: Rail) =>
      row(wrapper, 'Compare two exports').querySelector<HTMLElement>('button.nav-row-link'),
    name: 'Compare two exports',
  }
  const fromItem = {
    frame: () => space([liveRow('MAIN-1', { state: 'working', executor })]),
    press: (wrapper: Rail) => row(wrapper, 'MAIN-1').querySelector<HTMLElement>('.nav-row-open'),
    name: 'MAIN-1 Work MAIN-1',
  }

  it.each([
    ['a session’s row the frame drops', fromSession, () => space([]), workFold],
    [
      'a session’s row the frame moves into the long fold',
      fromSession,
      () => space([], [liveSession(SESSION, { ...NAMED, state: 'waiting', long: true })]),
      workFold,
    ],
    ['an item’s «Open session» whose row starts to fade', fromItem, () => space([]), workFold],
    ['a session’s row the refresh keeps', fromSession, fromSession.frame, () => 'pressed'],
  ])('stays open and usable after a refresh: %s', async (_, from, next, back) => {
    answerPlans(plan(vscode, { ...vscode, source: 'recorded' }, windowSteps))
    const { store, wrapper } = shellRail(from.frame())
    const pressed = from.press(wrapper)
    pressed?.focus()
    pressed?.click()
    await flushPromises()
    const first = buttonNamed('Open the project window in VS Code')
    expect(document.activeElement).toBe(first)

    store.accept(next())
    await flushPromises()
    const dialog = document.querySelector('[role="dialog"]')
    expect(dialog?.textContent).toContain(from.name)
    expect(document.activeElement).toBe(first)
    first.click()
    await flushPromises()
    buttonNamed('Open the session in VS Code').click()
    await flushPromises()
    expect(opened.mock.calls.map(([link]) => link)).toEqual([FOLDER_LINK, SESSION_LINK])
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    // Focus goes back to what opened the panel, or to the list's head once that has gone.
    const landed = back()
    expect(document.activeElement).toBe(landed === 'pressed' ? pressed : landed)
    expect(document.activeElement).not.toBe(document.body)
  })

  it.each([
    ['the space remains', space([])],
    ['no space remains', liveFrame([])],
  ] as const)(
    'gives focus to the phone’s panel when a row disappears and %s',
    async (_case, next) => {
      answerPlans(plan(vscode, { ...vscode, source: 'recorded' }, windowSteps))
      const { store } = shellRail(fromSession.frame())
      document.querySelector<HTMLElement>('.nav-work-rail')?.click()
      await flushPromises()
      const pressed = document.querySelector<HTMLElement>('.side-panel-body button.nav-row-link')
      expect(pressed?.textContent).toContain(NAMED.title)
      pressed?.focus()
      pressed?.click()
      await flushPromises()
      store.accept(next)
      await flushPromises()
      buttonNamed('Open the project window in VS Code').click()
      await flushPromises()
      buttonNamed('Open the session in VS Code').click()
      await flushPromises()
      expect(pressed?.isConnected).toBe(false)
      const sheet = document.querySelector('.side-panel-body')
      expect(sheet?.contains(document.activeElement)).toBe(true)
    },
  )
})
