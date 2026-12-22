/**
 * The sign each row of the rail's list draws in its lead, a session's row too, and how a row
 * with no work moving looks and says why it is there.
 */
import { createPinia, setActivePinia } from 'pinia'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { tooltipOf } from '@/shared/ui/tooltipAnchors.ts'

import { busyFrame, liveFrame, liveRow, liveSession, liveSpace } from '../support/liveFrame.ts'
import { detailOf, hintOf, rail, row, unmountRails } from '../support/navRail.ts'
import type { Rail } from '../support/navRail.ts'

beforeEach(() => {
  setActivePinia(createPinia())
  localStorage.clear()
})

afterEach(() => {
  unmountRails()
})

/** The sign a row draws in its lead, by the class that names it; null for none. */
const signOf = (wrapper: Rail, name: string) => {
  const lead = row(wrapper, name).querySelector('.nav-row-lead')
  const signs = [...(lead?.querySelectorAll('.session-sign') ?? [])]
  expect(signs.length).toBeLessThanOrEqual(1)
  const sign = signs[0]
  if (!sign) return null
  // Its host says the state in words; the sign says nothing to assistive technology.
  expect(sign.closest('[aria-hidden="true"]')).not.toBeNull()
  return [...sign.classList].find((each) => each.startsWith('session-sign-')) ?? null
}

it('omits the folder of the main project of a space, and names any other', () => {
  const sessions = [
    liveSession('00000000-0000-4000-8000-000000000176', { title: 'Compare exports' }),
  ]
  const main = liveSpace('MAIN', [], { name: 'Exports', sessions })
  const own = { project_id: 'example-project', display_name: 'Example project' }
  const other = { project_id: 'other', display_name: 'Other' }
  const renamed = { project_id: 'exports-2', display_name: 'Example Project' }
  for (const [projects, defaultProject, show] of [
    [[own], 'example-project', false],
    [[own, other], 'example-project', false],
    [[renamed, other], 'exports-2', false],
    [[own], null, false],
    [[own, other], 'other', true],
    [[own, other], null, true],
    [null, 'example-project', true],
  ] as const) {
    const space = { ...main, projects: projects && [...projects], default_project: defaultProject }
    const { wrapper } = rail(liveFrame([space]))
    const session = row(wrapper, 'Compare exports')
    expect(session.textContent.includes('example-project')).toBe(show)
    expect(session.querySelector('button')?.getAttribute('aria-label')).toContain('example-project')
    unmountRails()
  }
})

it('distinguishes conversations that differ only after a long common beginning in both lists', () => {
  const title = 'Сверка отчёта по международным перевозкам за '
  const sessions = ['март', 'апрель'].map((month, i) =>
    liveSession(`chat-${101 + i}`, { title: `${title}${month}`, asks: i === 1 }),
  )
  const { wrapper } = rail(liveFrame([liveSpace('MAIN', [], { sessions })]), 'ru')
  expect(signOf(wrapper, `chat-102 · ${title}апрель`)).toBe('session-sign-asks')
  expect(signOf(wrapper, `chat-101 · ${title}март`)).toBe('session-sign-waiting')
  for (const id of ['chat-101', 'chat-102']) {
    expect(wrapper.get(`[data-nav-session="${id}"]`).text()).toContain(`${id} · ${title}`)
    expect(wrapper.get('[data-nav-activity]').text()).toContain(`${id} · ${title}`)
  }
})

describe('the sign of a row', () => {
  it('draws the sign of its session in the lead, one per live state, a session’s too', () => {
    const { wrapper } = rail(
      liveFrame([
        liveSpace(
          'MAIN',
          [
            liveRow('MAIN-1', { state: 'working' }),
            liveRow('MAIN-2', { state: 'waiting', asks: true }),
            liveRow('MAIN-3', { state: 'waiting' }),
            liveRow('MAIN-4', { state: 'waiting', long: true }),
            liveRow('MAIN-5', { state: 'held' }),
            liveRow('MAIN-6', { state: 'quiet', quiet_since: '2026-11-01T00:00:00Z' }),
            liveRow('MAIN-7', { pinned: true }),
            liveRow('MAIN-8', { pinned: true, state_name: 'Done', is_terminal: true }),
          ],
          {
            sessions: [
              liveSession('00000000-0000-4000-8000-000000000001', { title: 'Asks', asks: true }),
            ],
          },
        ),
      ]),
    )
    expect(
      ['MAIN-1', 'MAIN-2', 'MAIN-3', 'MAIN-4', 'MAIN-5', 'MAIN-6', 'MAIN-7', 'MAIN-8', 'Asks'].map(
        (name) => signOf(wrapper, name),
      ),
    ).toEqual([
      'session-sign-working',
      'session-sign-asks',
      'session-sign-waiting',
      'session-sign-waiting',
      'session-sign-held',
      'session-sign-quiet',
      null,
      null,
      'session-sign-asks',
    ])
  })

  it('draws a closed item’s sign while a session is still on it', () => {
    const { wrapper } = rail(
      liveFrame([
        liveSpace('MAIN', [
          liveRow('MAIN-9', { state: 'working', state_name: 'Done', is_terminal: true }),
        ]),
      ]),
    )
    expect(signOf(wrapper, 'MAIN-9')).toBe('session-sign-working')
  })
})

describe('rows with no work moving', () => {
  it('mutes a quiet row, draws its quiet sign, and says since when it is silent', () => {
    const { wrapper } = rail(busyFrame(), 'ru')
    const quiet = row(wrapper, 'MAIN-14')
    expect(quiet.classList).toContain('muted')
    expect(quiet.querySelector('.nav-row-lead .session-sign-quiet')).not.toBeNull()
    expect(quiet.querySelector('.nav-row-link')?.getAttribute('aria-label')).toMatch(
      /^MAIN-14 Quiet claim, часть «Structured answers»: молчит с 03 нояб\.?$/u,
    )
    // The row draws its title and goal, not the quiet date: the hint says the date alone.
    expect(hintOf(quiet)).toMatch(/^молчит с 03 нояб\.?$/u)
    // A detail, which always shows, on the lead in the row's link: the row has none of its own.
    const lead = quiet.querySelector('.nav-row-link .nav-row-lead')
    expect(lead && tooltipOf(lead)?.clipped).toBe(false)
    expect(tooltipOf(quiet)).toBeUndefined()
  })

  it('keeps the sign’s room on a pinned row with no work, and says why it is there', () => {
    const { wrapper } = rail(busyFrame())
    const idle = row(wrapper, 'MAIN-20')
    const working = row(wrapper, 'MAIN-31')
    expect(idle.classList).toContain('muted')
    // The room stands on both rows; the sign only on the one with work.
    expect(idle.querySelector('.nav-row-lead')).not.toBeNull()
    expect(idle.querySelector('.nav-row-lead .session-sign')).toBeNull()
    expect(working.querySelector('.nav-row-lead .session-sign')).not.toBeNull()
    expect(hintOf(idle)).toBe('Pinned · no work now · Backlog')
    expect(idle.querySelector('.nav-row-link')?.getAttribute('aria-label')).toBe(
      'MAIN-20 Notes for the owner: Pinned · no work now · Backlog',
    )
    expect(idle.querySelector('.nav-row-meta')).toBeNull()
    expect(idle.querySelector('.nav-row-pin')?.getAttribute('aria-label')).toBe(
      'Pinned to the live queue: press to remove the pin',
    )
  })

  it('says a pinned closed item’s state on its line, after its number', () => {
    const { wrapper } = rail(busyFrame())
    const closed = row(wrapper, 'MAIN-7')
    expect(closed.classList).toContain('muted')
    expect(detailOf(closed)).toBe('7 · Done')
  })

  it('draws no caption counting the agents on no row', () => {
    const { wrapper } = rail(busyFrame(), 'ru')
    const notes = wrapper.findAll('.nav-tree-note').map((note) => note.text())
    expect(notes).toEqual(['Закреплённые'])
  })
})
