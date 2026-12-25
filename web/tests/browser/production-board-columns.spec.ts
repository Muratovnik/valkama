/**
 * The board of the default workflow's eight states, as a 3.0 read answers it, in the built
 * application, in English and in Russian, at a desk's width and a phone's.
 *
 * «Deferred» starts folded to a strip with its count and opens on a press, which at a phone's
 * width brings the opened column in by its nearest edge and focus to what folds it again, in
 * sight with its ring, as folding it back brings the strip in; a goal or stage
 * stands as a tile only while it is not accepted, in «Triage» or «Deferred»; a tile that stands
 * ready and the queue would still not give is muted and says why with a sign and a word, the
 * whole sentence its name; a drag to another column moves the tile, a drop in its own moves
 * nothing; and by stage each part of a lane's path opens its own card.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { planningWorkItemRef } from '@/shared/api/platformPlanningRefs.ts'
import { parsePlatformRoute } from '@/shared/api/platformRoute.ts'

import { boardRoute, cell, drag, expectColumnTotal, lane, shot, sight, tiles } from './boardPage.ts'
import { GOAL, serve, STAGE, toggle, WORDS } from './columnFoldFixture.ts'
import type { Move } from './columnFoldFixture.ts'
import { tokenInk } from './contrast.ts'
import { test } from './test.ts'
import { pairOnWideScreen } from './workspacePlacement.ts'

const board = (page: Page) => page.locator('.work-item-board')
const tile = (page: Page, reference: string) =>
  board(page).locator(`li[data-reference="${reference}"]`)
const openedCard = (page: Page) =>
  planningWorkItemRef(parsePlatformRoute(page.url()).entity)?.reference

for (const locale of ['en', 'ru'] as const)
  for (const width of [1280, 390]) {
    const words = WORDS[locale]

    test(`eight columns with Deferred folded to its count, opened and folded back by a press (${locale}, ${width}px)`, async ({
      page,
    }, info) => {
      await serve(page, locale, width)
      await page.goto(boardRoute())
      const strip = board(page).locator('.column-fold')
      await expect(strip).toHaveCount(1)
      await expect(board(page).locator('.work-item-column')).toHaveCount(7)
      const active = page.locator('[data-column-track][data-state="dev"] > header')
      await expectColumnTotal(active, {
        state: { en: 'In progress', ru: 'В работе' }[locale],
        count: '1',
      })
      expect(await active.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
      const unfold = toggle(page, words.unfold)
      await expect(unfold).toHaveAttribute('aria-expanded', 'false')
      await expect(strip).toContainText('2')
      const name = unfold.getByText(locale === 'ru' ? 'Отложено' : 'Deferred', { exact: true })
      await expect(name).toBeVisible()
      await expect(name).toHaveCSS('writing-mode', 'vertical-rl')
      const cut = await name.evaluate((node) => node.scrollHeight - node.clientHeight)
      expect(cut).toBeLessThanOrEqual(1)
      // Folded, the strip is narrow, and nothing of what it holds is drawn.
      expect(await strip.evaluate((node) => node.getBoundingClientRect().width <= 48)).toBe(true)
      await expect(tile(page, 'MAIN-611')).toHaveCount(0)
      await page.screenshot(shot(info, `kanban-${width}-deferred-folded-${locale}.png`))

      const neighbour = board(page).locator('.work-item-column[data-state="triage"]')
      const neighbourWidth = () => neighbour.evaluate((node) => node.getBoundingClientRect().width)
      const before = await neighbourWidth()
      await unfold.click()
      await expect(board(page).locator('.work-item-column')).toHaveCount(8)
      await expect(board(page).locator('.column-fold')).toHaveCount(0)
      expect(await neighbourWidth()).toBe(before)
      const column = board(page).locator('.work-item-column[data-state="deferred"]')
      await expect(column.locator('li[data-reference]')).toHaveCount(2)
      await column.scrollIntoViewIfNeeded()
      await page.screenshot(shot(info, `kanban-${width}-deferred-open-${locale}.png`))
      // The choice outlives a reload, and the same press on the open head folds it again.
      await page.reload()
      await expect(board(page).locator('.work-item-column')).toHaveCount(8)
      const fold = toggle(page, words.fold)
      await expect(fold).toHaveAttribute('aria-expanded', 'true')
      await fold.click()
      await expect(board(page).locator('.column-fold')).toHaveCount(1)
      expect(await neighbourWidth()).toBe(before)
      await expect(toggle(page, words.unfold)).toBeFocused()
    })

    test(`a goal or stage stands as a tile only in Triage and Deferred (${locale}, ${width}px)`, async ({
      page,
    }) => {
      await serve(page, locale, width)
      await page.goto(boardRoute())
      await toggle(page, words.unfold).click()
      await expect(
        cell(board(page), 'triage').locator('li[data-reference="MAIN-601"]'),
      ).toHaveCount(1)
      await expect(
        cell(board(page), 'deferred').locator('li[data-reference="MAIN-602"]'),
      ).toHaveCount(1)
      // Accepted, open or closed, a goal or stage is in no column.
      const drawn = await tiles(board(page))
      for (const reference of ['MAIN-603', 'MAIN-604', 'MAIN-605'])
        expect(drawn).not.toContain(reference)
      expect(drawn).toContain('MAIN-606')
    })

    test(`a tile the queue would not give is muted and says why in a word (${locale}, ${width}px)`, async ({
      page,
    }, info) => {
      await serve(page, locale, width)
      await page.goto(boardRoute())
      const column = board(page).locator('.work-item-column[data-state="ready"]')
      await column.scrollIntoViewIfNeeded()
      const given = tile(page, 'MAIN-606')
      await expect(given.locator('.tile-exceptions')).toHaveCount(0)
      await expect(given.locator('.work-item-tile')).not.toHaveClass(/withheld/u)

      for (const [reference, word, whole] of [
        ['MAIN-607', words.question, words.questionWhole],
        ['MAIN-608', words.byHand, words.byHandWhole],
      ] as const) {
        const held = tile(page, reference)
        await expect(held.locator('.work-item-tile')).toHaveClass(/withheld/u)
        const exception = held.locator('.tile-exceptions')
        // The sign stands at the end of the first line, and the word beside it or, short of
        // room, in its name: the whole sentence is what the open target is described by.
        await expect(exception.locator('svg')).toHaveCount(1)
        await expect(exception.locator('.facet-word[aria-hidden="true"]')).toHaveText(word)
        await expect(held.locator('.tile-open')).toHaveAccessibleDescription(
          new RegExp(whole.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`), 'u'),
        )
        const boxes = await held.evaluate((node) => {
          const line = node.querySelector('.tile-line')?.getBoundingClientRect()
          const mark = node.querySelector('.tile-exceptions')?.getBoundingClientRect()
          return { line: line?.right ?? 0, mark: mark?.right ?? 0 }
        })
        expect(boxes.mark).toBeLessThanOrEqual(boxes.line + 0.5)
        // Muted: the title takes the finished tile's ink, not the full one the given tile has.
        const ink = (where: typeof held) =>
          where.locator('.tile-open').evaluate((node) => getComputedStyle(node).color)
        expect(await ink(held)).not.toBe(await ink(given))
      }
      // A blocked tile names its blocker, and is muted too.
      const blocked = tile(page, 'MAIN-609')
      await expect(blocked.locator('.work-item-tile')).toHaveClass(/withheld/u)
      await expect(blocked.locator('.tile-exceptions')).toContainText('MAIN-610')
      // Work at work is not ready, which its column says: no word, no mute.
      const atWork = tile(page, 'MAIN-610')
      await expect(atWork.locator('.work-item-tile')).not.toHaveClass(/withheld/u)
      await expect(atWork.locator('.tile-exceptions')).toHaveCount(0)
      await page.screenshot(shot(info, `kanban-${width}-marks-muted-${locale}.png`))
    })

    test(`by stage, each part of a lane's path opens its own card (${locale}, ${width}px)`, async ({
      page,
    }, info) => {
      await serve(page, locale, width)
      await page.goto(boardRoute({ group: 'stage' }))
      const stageLane = lane(page, `${GOAL} › ${STAGE}`)
      await expect(stageLane).toBeVisible()
      const firstTrack = board(page).locator('.lanes-head [data-column-track]').first()
      const widthOfTrack = () => firstTrack.evaluate((node) => node.getBoundingClientRect().width)
      const foldedWidth = await widthOfTrack()
      await toggle(page, words.unfold).click()
      await expect(toggle(page, words.fold)).toBeFocused()
      expect(await widthOfTrack()).toBe(foldedWidth)
      await toggle(page, words.fold).click()
      expect(await widthOfTrack()).toBe(foldedWidth)
      const head = stageLane.locator('.lane-head')
      // The whole path is drawn on the heading's line, not clipped away beside the reference.
      const title = head.locator('.lane-title')
      expect(await title.evaluate((node) => node.getBoundingClientRect().width)).toBeGreaterThan(40)
      await stageLane.scrollIntoViewIfNeeded()
      await page.screenshot(shot(info, `kanban-${width}-by-stage-${locale}.png`))
      await head
        .getByRole('button', { name: `${words.open} MAIN-603 · ${GOAL}`, exact: true })
        .click()
      await expect.poll(() => openedCard(page)).toBe('MAIN-603')
      await pairOnWideScreen(page)
      await page.goBack()
      await expect.poll(() => openedCard(page)).toBeUndefined()
      await expect(page.locator('[data-workspace-tabs] [role="tab"]').first()).toHaveAttribute(
        'aria-selected',
        'true',
      )
      // Back selects the board. A wide window keeps the card in the adjacent pane.
      await expect(page.locator('.drawer')).toBeVisible({ visible: width === 1280 })
      await expect(stageLane).toBeVisible()
      await head
        .getByRole('button', { name: `${words.open} MAIN-604 · ${STAGE}`, exact: true })
        .click()
      await expect.poll(() => openedCard(page)).toBe('MAIN-604')
    })
  }

/**
 * Where the board stands across; whether each tile of `state` stands inside its box; and
 * whether the tile focus is in does.
 */
async function place(page: Page, state: string) {
  return board(page).evaluate((node, key) => {
    const box = node.getBoundingClientRect()
    const inside = (item: Element) => {
      const { left, right } = item.getBoundingClientRect()
      return left >= box.left - 1 && right <= box.right + 1
    }
    const focused = document.activeElement?.closest('li[data-reference]')
    return {
      across: Math.round(node.scrollLeft),
      shown: [...node.querySelectorAll(`ul[data-state="${key}"] li[data-reference]`)].map((item) =>
        inside(item),
      ),
      focused: focused ? inside(focused) : null,
    }
  }, state)
}

/** Presses `control` with the pointer or, focused first, with Enter from the keyboard. */
async function press(page: Page, control: ReturnType<Page['getByRole']>, how: 'pointer' | 'key') {
  if (how === 'pointer') {
    await control.click()
    return
  }
  await control.focus()
  await page.keyboard.press('Enter')
}

for (const locale of ['en', 'ru'] as const)
  for (const [width, along] of [
    // The narrow board leaves 40 px for the strip, an 8 px gap and the panel's inset of 12.
    [390, { end: 60 }],
    [1280, { across: 0 }],
  ] as const)
    for (const how of ['pointer', 'key'] as const)
      test(`opening Deferred brings its column in with focus on what folds it, its ring in sight (${locale}, ${width}px, ${how})`, async ({
        page,
      }) => {
        await serve(page, locale, width)
        await page.goto(boardRoute())
        await expect(board(page).locator('.column-fold')).toHaveCount(1)
        const before = await sight(board(page), 'deferred')
        expect(before).toMatchObject({ across: 0, track: true })
        await press(page, toggle(page, WORDS[locale].unfold), how)
        const fold = toggle(page, WORDS[locale].fold)
        await expect(fold).toBeFocused()
        // In whole; a press draws no ring, a key does, and it is in sight.
        await expect
          .poll(() => sight(board(page), 'deferred'))
          .toMatchObject({
            track: true,
            focus: true,
            ring: how === 'key' || null,
            ...along,
          })
      })

for (const locale of ['en', 'ru'] as const)
  test(`folding Deferred back on a board scrolled to it brings the strip in, focused (${locale}, 390px)`, async ({
    page,
  }) => {
    await serve(page, locale, 390)
    await page.goto(boardRoute())
    await toggle(page, WORDS[locale].unfold).click()
    const fold = toggle(page, WORDS[locale].fold)
    await expect(fold).toBeFocused()
    // The reader stands the board at the open column's start, as a swipe to it leaves it.
    await board(page).evaluate((node) => {
      const column = node.querySelector('.work-item-column[data-state="deferred"]')
      if (column)
        node.scrollLeft +=
          column.getBoundingClientRect().left - node.getBoundingClientRect().left - node.clientLeft
    })
    const swiped = await sight(board(page), 'deferred')
    expect(swiped.track).toBe(true)
    expect(swiped.across).toBeGreaterThan(0)
    await page.keyboard.press('Enter')
    await expect(toggle(page, WORDS[locale].unfold)).toBeFocused()
    await expect
      .poll(() => sight(board(page), 'deferred'))
      .toMatchObject({
        track: true,
        focus: true,
        ring: true,
      })
  })

// The arrows take the board across too: a walk to a column past its edge brings it in.
test('a walk across to a column past the edge of the board brings it in (390px)', async ({
  page,
}) => {
  await serve(page, 'en', 390)
  await page.goto(boardRoute())
  await tile(page, 'MAIN-601').getByRole('button').focus()
  const before = await place(page, 'ready')
  expect(before.shown.length).toBeGreaterThan(0)
  expect(before.shown).not.toContain(true)
  await page.keyboard.press('ArrowRight')
  await expect(cell(board(page), 'ready').locator('li[data-reference] :focus')).toHaveCount(1)
  const after = await place(page, 'ready')
  expect(after.across).toBeGreaterThan(0)
  expect(after.focused).toBe(true)
})

/** Drops a tile back on its own column, which asks the server for nothing. */
async function dropHome(page: Page, moves: Move[]) {
  await page.goto(boardRoute())
  const from = tile(page, 'MAIN-607')
  await from.scrollIntoViewIfNeeded()
  await drag(page, { from, to: cell(board(page), 'ready'), where: 'bottom', refused: true })
  await expect(board(page)).not.toHaveClass(/dragging/u)
  expect(moves).toEqual([])
  return from
}

test('a drag to another column asks for the move, a drop in its own asks nothing (1280px)', async ({
  page,
}) => {
  const moves = await serve(page, 'en', 1280)
  const from = await dropHome(page, moves)
  await drag(page, { from, to: cell(board(page), 'dev'), where: 'bottom' })
  await expect.poll(() => moves).toEqual([{ reference: 'MAIN-607', state: 'dev' }])
})

test('a drop in its own column asks nothing, and a phone shows one column at a time (390px)', async ({
  page,
}) => {
  const moves = await serve(page, 'en', 390)
  await dropHome(page, moves)
  // No second column stands on screen beside the tile's own to drop it on: what goes on past it
  // shows in the panel's inset alone.
  const shown = await board(page).evaluate((node) => {
    const box = node.getBoundingClientRect()
    const inset = Number.parseFloat(getComputedStyle(node).paddingLeft)
    return [...node.querySelectorAll('.work-item-column')].filter((column) => {
      const { left, right } = column.getBoundingClientRect()
      return right > box.left + inset && left < box.right - inset
    }).length
  })
  expect(shown).toBe(1)
})

for (const locale of ['en', 'ru'] as const)
  test(`the total stays beside the state on a narrower track (${locale})`, async ({ page }) => {
    await serve(page, locale, 1458)
    await page.goto(boardRoute())
    const header = page.locator('[data-column-track][data-state="dev"] > header')
    await expect(header.locator('[data-column-fold]')).toBeVisible()
    await expectColumnTotal(header, {
      state: { en: 'In progress', ru: 'В работе' }[locale],
      count: '1',
    })
  })

test('every column folds to its count and reopens from the keyboard', async ({ page }) => {
  const moves = await serve(page, 'en', 1280)
  await page.goto(boardRoute())
  const controls = board(page).locator('[data-column-fold]')
  await expect(controls).toHaveCount(8)
  const open = board(page).locator('[data-column-fold][aria-expanded="true"]')
  await expect(open).toHaveCount(7)
  for (const count of [6, 5, 4, 3, 2, 1, 0]) {
    await open.first().click()
    await expect(open).toHaveCount(count)
  }
  await expect(controls).toHaveText([
    'Triage1',
    'Deferred2',
    'Ready6',
    'In progress1',
    'Review0',
    'Blocked0',
    'Done0',
    'Cancelled0',
  ])
  await expect(controls.last()).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(toggle(page, 'Fold Cancelled')).toBeFocused()
  await toggle(page, 'Unfold Ready').click()
  await expect(cell(board(page), 'ready').locator('li[data-reference]')).toHaveCount(6)
  expect(moves).toEqual([])
})

for (const width of [1920, 1440, 390])
  test(`a tile keeps 4px from the scrollbar, and the fold sign stands over the bar at ${width}px`, async ({
    page,
  }) => {
    await serve(page, 'en', width, { done: 40 })
    await page.goto(boardRoute())
    const done = page.locator('[data-column-track][data-state="done"]')
    await done.scrollIntoViewIfNeeded()
    await expect(done.locator('li[data-reference]').first()).toBeVisible()
    const drawn = await done.evaluate((lane) => {
      const box = lane.querySelector<HTMLElement>('[data-column-scroll]')
      const tile = lane.querySelector('[data-board-tile]')?.getBoundingClientRect()
      const sign = lane.querySelector('[data-column-fold] svg')?.getBoundingClientRect()
      if (!box || !tile || !sign) throw new Error('The lane lost a part')
      const bar = box.offsetWidth - box.clientWidth
      // The thumb is drawn inside its bar by a clear border of its own.
      const inside = Number.parseFloat(
        getComputedStyle(box, '::-webkit-scrollbar-thumb').borderLeftWidth,
      )
      const end = box.getBoundingClientRect().right
      return {
        bar,
        gap: end - bar + inside - tile.right,
        overflows: box.scrollHeight > box.clientHeight,
        off: sign.left + sign.width / 2 - (end - bar / 2),
      }
    })
    expect(drawn.overflows).toBe(true)
    expect(drawn.bar).toBeGreaterThan(0)
    expect(drawn.gap).toBeCloseTo(4, 0)
    expect(Math.abs(drawn.off)).toBeLessThanOrEqual(0.5)
    // So near the edge a ground under the pointer would stand beside the sign and be cut.
    const fold = done.locator('[data-column-fold]')
    await fold.hover()
    await expect(fold).toHaveCSS('color', await tokenInk(page, '--color-text'))
    await expect(fold).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  })

test('fast scrolling reaches the entire Done archive without leaving the end between pages', async ({
  page,
}) => {
  await serve(page, 'en', 1280, { done: 217 })
  await page.goto(boardRoute())
  const done = page.locator('[data-column-track][data-state="done"]')
  await expect(done.locator('[data-column-total]')).toHaveText('217')
  await done.scrollIntoViewIfNeeded()
  const cards = done.locator('li[data-reference]')
  await expect(cards).toHaveCount(30)
  await done.locator('[data-column-scroll]').evaluate(async (box) => {
    for (let i = 0; i < 24 && box.querySelectorAll('li[data-reference]').length < 217; i++) {
      box.scrollTop = box.scrollHeight
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    }
  })
  await expect(cards).toHaveCount(217)
  await expect(cards.nth(200)).toHaveAttribute('data-reference', 'MAIN-1200')
  await expect(cards.last()).toHaveAttribute('data-reference', 'MAIN-1216')
  await toggle(page, 'Fold Done').click()
  await expect(toggle(page, 'Unfold Done')).toContainText('217')
  await expect(cards).toHaveCount(0)
  await toggle(page, 'Unfold Done').click()
  await expect(cards).toHaveCount(30)
})
