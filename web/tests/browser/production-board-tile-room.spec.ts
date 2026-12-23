/**
 * The room a full tile takes on the board, in the built application: every lane starts on one
 * line, whichever of them says its agents at work; a lane holds five whole tiles at 1600×1000;
 * and a tile's time, executor and conditions stand on one line, where the time gives way first
 * and stays whole in its hint and its name.
 *
 * Every tile here says all it can: a title of several lines, labels, a time, an executor and
 * conditions. A board of short tiles would hold five of them however they were laid out.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { openBoard } from './boardPage.ts'
import { brief, serve } from './columnFoldFixture.ts'
import { whole } from './cutFieldPage.ts'
import { expectNoSilentClipping } from './overflow.ts'
import { test } from './test.ts'

const fullTile = (number: number, state: string, held = true) =>
  brief(
    number,
    'Read the settings of every environment once and keep the answer until one of them changes its file, so that opening the page waits for nothing',
    state,
    {
      labels: ['platform', 'reading'],
      claim_ref: held ? 'claude (session 0a1b2c3d)' : '',
      claim_state: held ? 'live' : null,
      timing: {
        state_since: '2026-02-05T10:17:00Z',
        last_activity_at: '2026-02-05T10:17:00Z',
      },
      checklist: ['One', 'Two', 'Three'].map((text, index) => ({
        id: `00000000-0000-4000-8000-${String(number * 10 + index).padStart(12, '0')}`,
        text,
        done: index < 2,
        claimed_by: '',
        done_by: index < 2 ? 'claude' : '',
        by_previous_holder: false,
      })),
    },
  )

/** Eight full tiles in each open state the board shows first; one of them is worked on. */
const FULL = ['triage', 'ready', 'dev', 'review'].flatMap((state, at) =>
  Array.from({ length: 8 }, (_, index) =>
    fullTile(at === 2 && index === 0 ? 610 : 700 + at * 10 + index, state, at !== 0),
  ),
)

async function openFull(page: Page, width: number, height: number, locale: 'en' | 'ru') {
  await serve(page, locale, width, { work: FULL })
  await page.setViewportSize({ width, height })
  await openBoard(page, {})
  await page.evaluate(() => document.fonts.ready)
}

/** Each lane on screen: where its first tile starts and how many of its tiles show whole. */
const lanes = (page: Page) =>
  page.locator('.work-item-board .work-item-column').evaluateAll((columns) =>
    columns.flatMap((column) => {
      const tiles = [...column.querySelectorAll('[data-board-tile]')].map((tile) =>
        tile.getBoundingClientRect(),
      )
      const [first] = tiles
      if (!first || first.left > innerWidth) return []
      const seen = tiles.filter(
        (tile) => tile.bottom <= Math.min(innerHeight, column.getBoundingClientRect().bottom),
      )
      return [{ start: first.top, whole: seen.length }]
    }),
  )

// Tiles of 156 to 176px left three or four whole ones, and a head that said the agents at work
// on a second line started its lane lower than the rest.
for (const { width, height, columns, least } of [
  { width: 1600, height: 1000, columns: 4, least: 5 },
  { width: 1440, height: 900, columns: 4, least: 4 },
  { width: 1024, height: 768, columns: 2, least: 3 },
])
  for (const locale of ['en', 'ru'] as const)
    test(`every lane at ${width}×${height} starts on one line and shows ${least} whole tiles in ${locale}`, async ({
      page,
    }) => {
      await openFull(page, width, height, locale)
      const shown = await lanes(page)
      expect(shown.length).toBeGreaterThanOrEqual(columns)
      expect(new Set(shown.map(({ start }) => Math.round(start))).size).toBe(1)
      for (const one of shown) expect(one.whole).toBeGreaterThanOrEqual(least)
    })

for (const width of [1600, 1440, 1024, 390])
  test(`the time, the executor and the conditions share a tile's last line at ${width}px`, async ({
    page,
  }) => {
    await openFull(page, width, 900, 'ru')
    const tile = page.locator('[data-reference="MAIN-610"] .work-item-tile')
    const foot = await tile.evaluate((node) => {
      const box = (selector: string) => {
        const part = node.querySelector(selector)?.getBoundingClientRect()
        return part
          ? { middle: part.top + part.height / 2, left: part.left, right: part.right }
          : null
      }
      return {
        edge: node.getBoundingClientRect().right,
        parts: [
          box('.tile-timing time'),
          box('[data-facet="holder"]'),
          box('.tile-facts > :last-child'),
        ],
      }
    })
    const [time, holder, steps] = foot.parts
    for (const part of [holder, steps])
      expect(Math.abs((part?.middle ?? Number.NaN) - (time?.middle ?? 0))).toBeLessThanOrEqual(1.5)
    expect(time?.right).toBeLessThanOrEqual(holder?.left ?? 0)
    expect(holder?.right).toBeLessThanOrEqual(steps?.left ?? 0)
    expect(steps?.right).toBeLessThanOrEqual(foot.edge)
    await expect(tile.locator('.tile-facts')).toContainText('2/3')
    await expectNoSilentClipping(page, `the board at ${width}px`, '.tile-facts')
  })

test('a line with no room for all of it cuts the time first, whole in its hint and its name', async ({
  page,
}) => {
  await openFull(page, 1440, 900, 'ru')
  const tile = page.locator('[data-reference="MAIN-610"] .work-item-tile')
  const time = tile.locator('.tile-timing time')
  const marks = tile.locator('.tile-facts')
  const roomy = await marks.boundingBox()
  await tile.evaluate((node) => {
    node.style.inlineSize = '180px'
  })
  await expect
    .poll(() => time.evaluate((node) => node.scrollHeight > node.clientHeight + 2))
    .toBe(true)
  const tight = await marks.boundingBox()
  expect(tight?.width).toBeCloseTo(roomy?.width ?? 0, 0)
  await expect(tile.locator('.tile-timing').getByRole('button')).toHaveAccessibleName(/назад/u)
  await time.hover()
  await expect(whole(page)).toHaveText(/назад$/u)
})
