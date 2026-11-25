/**
 * Focus a key brings onto a row, or onto a press, whose cut words stand in a part inside it, in
 * the real app over the browser double. The oracle is the requirement (`DESIGN.md`, Hints): focus
 * a key brings shows the whole words of what it stands on at once, and a cut text in a row of a
 * tree, or in a press, is reached as that row or press, so focus on the row shows the cut words it
 * holds. Before, focus on such a row showed nothing: the hint was looked for only on the row and
 * what holds it, never in it, so a keyboard reader who sees never read a long title there.
 *
 * At 1440 and 1024 pixels, in both languages, on a goal's contents (`ChainContents`): ↓ from a
 * row with a cut title onto one whose title stands whole shows nothing, ↑ back lays the cut
 * title's whole words at once; → into the row's cells keeps them on the title's cell and lays the
 * holder's on the holder's cell, and ← back to the row lays the title's again; a width that leaves
 * the title whole takes them down with focus still on the row, and one that cuts it lays them
 * again; Escape takes them down and leaves focus on the row, and ↓ to the next cut row lays that
 * one's. A reader hears the row as before, its reference and its title once. On a chain's list
 * (`ChainMembers`), whose rows are presses, Tab onto a row lays its cut title's whole words. On
 * the goals of Volumes (`VolumesGoals`) a long title wraps rather than being cut, so focus on its
 * row lays words exactly while its title is cut, which the run records. At a phone's 390 and 320
 * only that nothing breaks: the focused row and the whole words in sight and in the window, and
 * no sideways scroll. Each run prints what it measured.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { chainResponse } from '../fixtures/chain.ts'
import { goalRow, volumesAnswer } from '../support/volumesDouble.ts'
import { record } from './analyticsPage.ts'
import { installBackend } from './backend.ts'
import { retitledChain, serve, smallChain } from './chainFixtures.ts'
import { boxOf, wholeText } from './hintFramesPage.ts'
import { spaceScope, workItemRef } from './planningFixtures.ts'
import { test } from './test.ts'

test.use({ actionTimeout: 10_000 })
const check = expect.configure({ timeout: 10_000 })

const ROOT = workItemRef.reference
/** About 120 characters: cut on its one line in the contents' column at every width here. */
const LONG_TITLE =
  'Rebuild the telemetry intake of the ground station, its replay queue and the handover notes kept for the night shift'
const NEXT_TITLE =
  'Move the spare parts ledger of the hangar onto the shared inventory, with the counts checked against the last audit'
const SHORT_TITLE = 'Tidy notes'
/** A holder whose name is cut in the holder's column. */
const HOLDER_WORDS = 'reviewer of the night shift handover notes'
const LONG_HOLDER = `${HOLDER_WORDS} (session 4f2a91c0-0000-4000-8000-000000000001)`
const CHAIN_TAB = { en: 'Chain', ru: 'Цепочка' }

const id = (number: number) => `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`
const DEV = { key: 'dev', name: 'Development', category: 'active', is_terminal: false } as const

function member(number: number, title: string, claim = '') {
  return {
    work_item_id: id(number),
    reference: `MAIN-${number}`,
    title,
    kind: 'task',
    state: DEV,
    open: true,
    container_state: null,
    claim_ref: claim,
    claim_state: claim ? 'live' : null,
    parent_reference: ROOT,
    created_at: '2026-10-20T10:00:00Z',
    closed_at: null,
    workable: false,
    queue_order: null,
  }
}

/** The goal's contents: a task with a cut title and a cut holder, a short one, and another cut. */
function contents() {
  const members = [
    member(1601, LONG_TITLE, LONG_HOLDER),
    member(1602, SHORT_TITLE),
    member(1603, NEXT_TITLE),
  ]
  const { chain } = smallChain()
  return {
    ...chain,
    root: { ...chain.root, totals: { chain: 16, tree: members.length } },
    scope: 'tree',
    total: members.length,
    closed: 0,
    open: members.length,
    workable: 0,
    by_category: { active: members.length },
    by_container_state: {},
    by_project: [],
    origins: [],
    members,
    edges: [],
  }
}

const cardAddress = () =>
  serializePlatformRoute({
    module_id: 'planning',
    scope: spaceScope,
    entity: planningWorkItemEntity(workItemRef),
  })

/** Open the card's Chain tab from the keys, so focus is the keyboard's from the start. */
async function showChain(page: Page, locale: 'en' | 'ru') {
  await page.locator('.drawer').getByRole('tab', { name: CHAIN_TAB[locale], exact: true }).focus()
  await page.keyboard.press('Enter')
  await check(page.locator('.drawer section.chain')).toBeVisible()
  // Measured once the drawer has slid in, not on its way.
  await check(page.locator('.drawer')).toHaveCSS('transform', 'none')
  await page.evaluate(() => document.fonts.ready)
}

/** The goal's card on its contents: the tree and its rows by reference. */
async function openContents(page: Page, locale: 'en' | 'ru') {
  await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
  // An accepted open goal, so its card opens on what it holds.
  await installBackend(page, {
    card: (read) => ({
      ...read,
      kind: 'goal',
      state: null,
      container_state: 'in_progress',
      claim_ref: '',
      claim_state: null,
      claim: null,
    }),
  })
  await page.route('**/api/planning/work-item/chain?*', (route) =>
    route.fulfill({ json: chainResponse(contents() as never) }),
  )
  await page.goto(cardAddress())
  await showChain(page, locale)
  const tree = page.locator('.drawer section.chain').getByRole('treegrid')
  await check(tree).toBeVisible()
  const row = (number: number) => tree.locator(`tr[data-reference="MAIN-${number}"]`)
  await check(tree.locator('tbody tr[data-reference]')).toHaveCount(3)
  return { tree, row }
}

/** The texts in `within` whose hint is their cut words whole, in reading order. */
const hinted = (within: Locator) => within.locator('[data-tooltip]')

/** The cell of a tree's row a text stands in, which the row's → and ← move focus to. */
const cellOf = (text: Locator) => text.locator('xpath=ancestor::td[1]')

/** Whether the element holds more than it shows across, as its one line's ellipsis cuts it. */
const cut = (text: Locator) => text.evaluate((element) => element.scrollWidth > element.clientWidth)

/** What the browser tells assistive technology of the focused element: its role and its name. */
async function focusedNode(page: Page) {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Accessibility.enable')
  const { result } = await cdp.send('Runtime.evaluate', { expression: 'document.activeElement' })
  const { nodes } = await cdp.send('Accessibility.getPartialAXTree', {
    objectId: result.objectId,
    fetchRelatives: false,
  })
  await cdp.detach()
  const [node] = nodes
  return { role: node?.role?.value ?? null, name: node?.name?.value ?? null }
}

for (const locale of ['en', 'ru'] as const)
  for (const width of [1440, 1024])
    test(`in ${locale} at ${width}px, focus on a tree's row shows its cut title whole`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height: 900 })
      const { tree, row } = await openContents(page, locale)
      const whole = wholeText(page)
      const [first, short, next] = [row(1601), row(1602), row(1603)]
      // The row's hinted texts by their words: the title, the state's word and the holder.
      await check(hinted(first)).toHaveCount(3)
      const title = hinted(first).filter({ hasText: LONG_TITLE })
      const holder = hinted(first).filter({ hasText: HOLDER_WORDS })
      await check(title).toHaveCount(1)
      await check(holder).toHaveCount(1)
      await check(title).toHaveText(LONG_TITLE)
      expect(await cut(title), 'the long title is cut').toBe(true)
      expect(await cut(holder), 'the long holder is cut').toBe(true)
      expect(await cut(hinted(short).first()), 'the short title stands whole').toBe(false)
      const heard = await first.ariaSnapshot()

      await first.focus()
      await page.keyboard.press('ArrowDown')
      await check(short, '↓ goes to the short row').toBeFocused()
      await check(whole, 'a whole title shows nothing').toBeHidden()
      await page.keyboard.press('ArrowUp')
      await check(first, '↑ comes back to the cut row').toBeFocused()
      await check(whole, 'its cut title whole, at once').toBeVisible()
      await check(whole).toHaveText(LONG_TITLE)
      expect(await first.ariaSnapshot(), 'heard as before').toBe(heard)
      const told = await focusedNode(page)
      expect(told, 'the row says its reference and its title, once').toEqual({
        role: 'row',
        name: `MAIN-1601 ${LONG_TITLE}`,
      })
      await page.screenshot({ path: info.outputPath(`row-${locale}-${width}.png`) })

      await page.keyboard.press('ArrowRight')
      await check(cellOf(title), '→ goes into the title’s cell').toBeFocused()
      await check(whole, 'which keeps the title whole').toHaveText(LONG_TITLE)
      await page.keyboard.press('ArrowRight')
      await page.keyboard.press('ArrowRight')
      await check(cellOf(holder), '→ goes on to the holder’s cell').toBeFocused()
      await check(whole, 'which lays the holder whole').toHaveText(
        (await holder.textContent()) ?? '',
      )
      await page.keyboard.press('ArrowLeft')
      await page.keyboard.press('ArrowLeft')
      await page.keyboard.press('ArrowLeft')
      await check(first, '← goes back to the row').toBeFocused()
      await check(whole, 'and the title whole again').toHaveText(LONG_TITLE)

      // The table made as wide as the window five times over stands for a panel that widens.
      const table = tree.locator('xpath=ancestor-or-self::table')
      await table.evaluate((element: HTMLElement) => {
        element.style.width = `${window.innerWidth * 5}px`
      })
      await check.poll(() => cut(title), 'whole in a wide table').toBe(false)
      await check(whole, 'a width that leaves the title whole takes its words down').toBeHidden()
      await check(first, 'with focus still on the row').toBeFocused()
      await table.evaluate((element: HTMLElement) => {
        element.style.width = ''
      })
      await check.poll(() => cut(title)).toBe(true)
      await check(whole, 'one that cuts it lays the words again').toHaveText(LONG_TITLE)

      await page.keyboard.press('Escape')
      await check(whole, 'Escape takes the words down').toBeHidden()
      await check(first, 'and leaves focus on the row').toBeFocused()
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('ArrowDown')
      await check(next, '↓ goes on to the next cut row').toBeFocused()
      await check(whole, 'which lays its title whole').toHaveText(NEXT_TITLE)
      await record(info, `tree row ${locale} ${width}`, { heard, told })
    })

for (const locale of ['en', 'ru'] as const)
  for (const width of [1440, 1024])
    test(`in ${locale} at ${width}px, Tab onto a chain's row shows its cut title whole`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height: 900 })
      await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
      await installBackend(page)
      await serve(page, retitledChain(smallChain(), LONG_TITLE).chain)
      await page.goto(cardAddress())
      await showChain(page, locale)
      // Every member wears the long title, so whichever row Tab lands on holds it.
      const rows = page.locator('.drawer section.chain button[data-reference]')
      await check(rows.nth(1)).toBeVisible()
      const focused = page.locator('.drawer section.chain button[data-reference]:focus')
      await rows.nth(0).focus()
      await page.keyboard.press('Tab')
      await check(focused, 'Tab goes to the next row').toHaveCount(1)
      const title = hinted(focused).first()
      await check(title).toHaveText(LONG_TITLE)
      expect(await cut(title), 'the long title is cut').toBe(true)
      await check(wholeText(page), 'its cut title whole, at once').toHaveText(LONG_TITLE)
      const heard = await focused.ariaSnapshot()
      await page.keyboard.press('Escape')
      await check(wholeText(page), 'Escape takes the words down').toBeHidden()
      await check(focused, 'and leaves focus on the row').toHaveCount(1)
      expect(await focused.ariaSnapshot(), 'heard the same with the words down').toBe(heard)
      await page.screenshot({ path: info.outputPath(`chain-row-${locale}-${width}.png`) })
      await record(info, `chain row ${locale} ${width}`, { heard })
    })

for (const locale of ['en', 'ru'] as const)
  for (const width of [1440, 1024])
    test(`in ${locale} at ${width}px, focus on a goal's row in Volumes lays words only while its title is cut`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height: 900 })
      await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
      await installBackend(page)
      const goals = [
        goalRow({ reference: 'MAIN-10', title: LONG_TITLE, total: 2, closed: 1 }),
        goalRow({ reference: 'MAIN-11', title: SHORT_TITLE, total: 1 }),
      ]
      await page.route('**/api/planning/volumes?*', (route) =>
        route.fulfill({ json: volumesAnswer({ goals }) }),
      )
      await page.goto(serializePlatformRoute({ module_id: 'volumes', scope: spaceScope }))
      const rows = page.locator('.volumes-page tr[data-reference]')
      await check(rows).toHaveCount(2)
      await page.evaluate(() => document.fonts.ready)
      const title = rows.nth(0).locator('[data-part="title"]')
      await check(title).toHaveText(LONG_TITLE)
      const isCut = await title.evaluate(
        (element) =>
          element.scrollWidth > element.clientWidth ||
          element.scrollHeight > element.clientHeight + 1,
      )
      await rows.nth(1).focus()
      await page.keyboard.press('ArrowUp')
      await check(rows.nth(0)).toBeFocused()
      await check(wholeText(page), 'words laid exactly while the title is cut').toBeVisible({
        visible: isCut,
      })
      expect(await wholeText(page).count(), 'one whole text at most').toBeLessThanOrEqual(1)
      await record(info, `volumes row ${locale} ${width}`, { isCut })
    })

/** Where the focused row and the whole words stand, and which stand past the window's edges. */
async function inWindow(page: Page, focused: Locator) {
  const boxes = { row: await boxOf(focused), whole: await boxOf(wholeText(page)) }
  const room = await page.evaluate(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
    sideways: document.documentElement.scrollWidth > window.innerWidth,
  }))
  const outside = Object.entries(boxes)
    .filter(
      ([, box]) =>
        box.left < 0 || box.top < 0 || box.right > room.width || box.bottom > room.height,
    )
    .map(([part]) => part)
  return { ...boxes, drawer: await boxOf(page.locator('.drawer')), room, outside }
}

for (const locale of ['en', 'ru'] as const)
  for (const width of [390, 320])
    test(`in ${locale} at ${width}px, focus on a tree's cut row breaks nothing`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height: 844 })
      const { row } = await openContents(page, locale)
      expect(await cut(hinted(row(1601)).first()), 'the long title is cut').toBe(true)
      await row(1601).focus()
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('ArrowUp')
      await check(row(1601)).toBeFocused()
      await check(wholeText(page)).toHaveText(LONG_TITLE)
      const seen = await inWindow(page, row(1601))
      await page.screenshot({ path: info.outputPath(`row-${locale}-${width}.png`) })
      await record(info, `tree row ${locale} ${width}`, seen)
      expect.soft(seen.room.sideways, 'no sideways scroll').toBe(false)
      expect.soft(seen.outside, 'the row and the whole words in the window').toEqual([])
    })
