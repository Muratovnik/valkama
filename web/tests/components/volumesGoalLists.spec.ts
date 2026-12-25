/**
 * Which goals the Volumes tree lists and in what order (DESIGN.md, «Volumes»): it opens on the
 * goals still open, the one whose work moved last first; the choice in the heading lists those
 * closed in the period or both, each named with its count; and a goal asked for by name is shown
 * whatever list it stands in.
 */
import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import VolumesGoals from '@/pages/volumes/components/VolumesGoals.vue'

import { goalRow, volumesAnswer, volumesDouble } from '../support/volumesDouble.ts'
import { figure, forgetShell, mountPage, NOW } from './volumesPageHost.ts'
import type { Page } from './volumesPageHost.ts'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  forgetShell()
})

const DONE = '00000000-0000-4000-8000-00000000d00e'

/** Three open goals and a done one, the server's order being by number. */
const GOALS = [
  goalRow({ reference: 'MAIN-1', moved: { at: '2026-03-01T09:00:00Z', reference: 'MAIN-41' } }),
  goalRow({ reference: 'MAIN-2', moved: { at: '2026-03-03T12:00:00Z', reference: 'MAIN-42' } }),
  goalRow({
    id: DONE,
    reference: 'MAIN-3',
    open: false,
    moved: { at: '2026-03-03T14:00:00Z', reference: 'MAIN-3' },
  }),
  goalRow({ reference: 'MAIN-4', moved: { at: '2026-03-02T15:00:00Z', reference: 'MAIN-44' } }),
]

const listed = (page: Page) =>
  page.findAll('tr[data-reference]').map((row) => row.attributes('data-reference'))
/** The choice of lists in the heading, each by its words. */
const lists = (page: Page) => page.getComponent(VolumesGoals).findAll('[role="radio"]')
const chosen = (page: Page) =>
  lists(page)
    .filter((list) => list.attributes('aria-checked') === 'true')
    .map((list) => list.text())

async function open(goals = GOALS) {
  const page = mountPage(volumesDouble(() => volumesAnswer({ goals })))
  await flushPromises()
  return page
}

it('opens on the open goals, the newest movement first', async () => {
  const page = await open()
  expect(listed(page)).toEqual(['MAIN-2', 'MAIN-4', 'MAIN-1'])
  expect(lists(page).map((list) => list.text())).toEqual(['Open 3', 'Closed 1', 'All 4'])
  expect(chosen(page)).toEqual(['Open 3'])
})

it('says how long ago work under a goal moved, with the card that did in its hint', async () => {
  const page = await open()
  const moved = figure(page, 'MAIN-2', 'moved')
  expect(moved.text()).toMatch(/^3\sh$/u)
  expect(moved.attributes('aria-description')).toMatch(/^MAIN-42 · /u)
})

it('lists the goals closed in the period, and all of them', async () => {
  const page = await open()
  await lists(page)[1]?.trigger('click')
  expect(listed(page)).toEqual(['MAIN-3'])
  await lists(page)[2]?.trigger('click')
  expect(listed(page)).toEqual(['MAIN-3', 'MAIN-2', 'MAIN-4', 'MAIN-1'])
})

it('opens on all of them where none is open', async () => {
  const page = await open([goalRow({ reference: 'MAIN-7', open: false })])
  expect(listed(page)).toEqual(['MAIN-7'])
  expect(chosen(page)).toEqual(['All 1'])
})

it('shows a closed goal asked for by its name, and leaves the list alone for an open one', async () => {
  const page = await open()
  const goals = page.getComponent(VolumesGoals)
  await goals.vm.show(String(GOALS[1]?.work_item_id))
  await flushPromises()
  expect(chosen(page)).toEqual(['Open 3'])
  await goals.vm.show(DONE)
  await flushPromises()
  expect(chosen(page)).toEqual(['All 4'])
  expect(document.activeElement).toBe(page.get('[data-reference="MAIN-3"]').element)
})

/** Thirty-four open goals, `MAIN-101` moved last, the thirtieth with two stages under it. */
const MANY = Array.from({ length: 34 }, (_, index) => {
  const reference = `MAIN-${101 + index}`
  const at = new Date(Date.parse('2026-03-03T12:00:00Z') - index * 60_000).toISOString()
  const stage = (number: number) =>
    goalRow({ reference: `MAIN-${number}`, kind: 'stage', parent: reference })
  return goalRow({
    reference,
    moved: { at, reference },
    children: index === 29 ? [stage(201), stage(202)] : [],
  })
})

it('begins with the first thirty rows, ended at a whole goal, and gives the rest on request', async () => {
  const page = await open(MANY)
  expect(listed(page)).toHaveLength(32)
  expect(listed(page).slice(-3)).toEqual(['MAIN-130', 'MAIN-201', 'MAIN-202'])
  const all = page.getComponent(VolumesGoals).get('.show-all-rows')
  expect(all.text()).toBe('Show all 34')

  await page.get('[data-reference="MAIN-101"]').trigger('keydown', { key: 'End' })
  expect(document.activeElement).toBe(page.get('[data-reference="MAIN-202"]').element)

  await all.trigger('click')
  await flushPromises()
  expect(listed(page)).toHaveLength(36)
  expect(document.activeElement).toBe(page.get('[data-reference="MAIN-131"]').element)
})

it('brings a goal past the first rows in when it is asked for by its name', async () => {
  const page = await open(MANY)
  await page.getComponent(VolumesGoals).vm.show(String(MANY[33]?.work_item_id))
  await flushPromises()
  expect(document.activeElement).toBe(page.get('[data-reference="MAIN-134"]').element)
})
