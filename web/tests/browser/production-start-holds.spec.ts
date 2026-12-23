/**
 * Twenty goals that wait for the owner's word, started from «Needs my answer»: at every width and
 * in both languages each row is whole with its press in it; the keyboard alone starts one and then
 * all, one refused staying with its reason; a key held down starts one alone; and a pointer that
 * has not moved starts nothing that came up under it, whoever took the row above away.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import type { StartHold } from '@/shared/api/inputRequestModel.ts'

import { requestList } from '../support/inputRequests.ts'
import { present } from '../support/present.ts'
import { startHold } from '../support/startHolds.ts'
import { inboxTab, requestsRow } from './inboxPage.ts'
import { expectNoSilentClipping } from './overflow.ts'
import { spaceRef } from './planningFixtures.ts'
import { ofPurpose, openKinds } from './questionKindsPage.ts'
import { test } from './test.ts'

const WORDS = {
  en: {
    tab: 'Start 20',
    one: 'Start MAIN-501',
    next: 'Start MAIN-502',
    all: (n: number) => `Start all: ${n}`,
    ask: 'Start all at once: 19? Agents will be able to take the open tasks under them: 206.',
    confirm: 'Yes, start 19',
    started: 'Started: MAIN-501.',
    part: 'Started: 18 of 19. Not started: 1, the reason is in its row.',
  },
  ru: {
    tab: 'Начать 20',
    one: 'Начать MAIN-501',
    next: 'Начать MAIN-502',
    all: (n: number) => `Начать все: ${n}`,
    ask: 'Начать все сразу: 19? Агенты смогут взять открытые задачи внутри: 206.',
    confirm: 'Да, начать 19',
    started: 'Начато: MAIN-501.',
    part: 'Начато: 18 из 19. Не начато: 1, причина указана в строке.',
  },
} as const

/** The goal the server refuses to start in the first try of all. */
const REFUSED = 'MAIN-507'
/** Twenty, the `n`th with `n` open tasks; the third a stage under the second, which waits too. */
const holds = (): StartHold[] =>
  Array.from({ length: 20 }, (_, index) => {
    const n = index + 1
    return startHold(n, {
      target: { space_ref: spaceRef, reference: `MAIN-${500 + n}`, writable: true },
      title: `Goal ${n}: the settings window says what it saves and what it leaves as it was`,
      ...(n === 3 ? { kind: 'stage', waits_on: 'MAIN-502' } : {}),
    })
  })

/** The section open on the tab, over a server that keeps what still waits. */
async function openStarts(page: Page, locale: 'en' | 'ru', width: number) {
  await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
  let held = holds()
  let refusals = 0
  const writes: unknown[] = []
  const entries = [ofPurpose(null)]
  const { section } = await openKinds(page, entries, width, {
    prepare: async () => {
      await page.route('**/api/modules/planning/requests?**', (route) => {
        const query = new URL(route.request().url()).searchParams
        return query.get('scope_kind') === 'global' && query.get('status') === 'pending'
          ? route.fulfill({ json: { ...requestList(entries), start_holds: held } })
          : route.fallback()
      })
      await page.route('**/api/planning/work-item/apply', (route) => {
        const { id, start } = route.request().postDataJSON() as { id: string; start: unknown }
        writes.push({ id, start })
        if (id === REFUSED && !refusals++)
          return route.fulfill({
            status: 409,
            json: { error: { code: 'workflow_guard', message: '[blocker] It cannot start yet' } },
          })
        held = held.filter(({ target }) => target.reference !== id)
        return route.fulfill({ json: { ok: true } })
      })
    },
  })
  await inboxTab(section, 'start').click()
  const rows = section.locator('[data-start-hold]')
  await expect(rows).toHaveCount(20)
  /** Somebody else started it: the next read no longer brings it. */
  const leave = (reference: string) => {
    held = held.filter(({ target }) => target.reference !== reference)
  }
  return { leave, rows, section, writes }
}

for (const width of [1440, 1024, 390])
  for (const locale of ['ru', 'en'] as const) {
    const words = WORDS[locale]

    test(`at ${width}px in ${locale} every row is whole, and the rail counts none of them`, async ({
      page,
    }, info) => {
      const { rows, section } = await openStarts(page, locale, width)
      await expect(inboxTab(section, 'start')).toHaveText(words.tab)
      // One question waits; twenty goals the owner put off themselves add nothing to it.
      await expect(requestsRow(page)).toContainText('1')
      await expect(requestsRow(page)).not.toContainText('2')
      const pane = present(await section.boundingBox(), 'section')
      for (const row of await rows.all()) {
        const [box, press] = await Promise.all([
          row.boundingBox(),
          row.getByRole('button').boundingBox(),
        ])
        const { x, width: wide } = present(box, 'row')
        const button = present(press, 'press')
        expect(x + wide).toBeLessThanOrEqual(pane.x + pane.width)
        expect(button.x + button.width).toBeLessThanOrEqual(x + wide)
        expect(
          await row.evaluate((element) => element.scrollWidth - element.clientWidth),
        ).toBeLessThanOrEqual(0)
      }
      await expect(rows.nth(2).locator('[data-start-over]')).toContainText('MAIN-502')
      await expect(section.locator('[data-start-over]')).toHaveCount(1)
      await expectNoSilentClipping(page, `start ${width} ${locale}`, '.start-holds')
      await page.screenshot({ path: info.outputPath(`start-${width}-${locale}.png`) })
      await section.getByRole('button', { name: words.all(20), exact: true }).click()
      await expectNoSilentClipping(page, `start asked ${width} ${locale}`, '.start-holds')
      await page.screenshot({ path: info.outputPath(`start-asked-${width}-${locale}.png`) })
    })
  }

for (const [width, locale] of [
  [1440, 'ru'],
  [390, 'en'],
] as const) {
  const words = WORDS[locale]

  test(`at ${width}px in ${locale} the keyboard alone starts one, then all, and the refused one again`, async ({
    page,
  }, info) => {
    const { rows, section, writes } = await openStarts(page, locale, width)
    const named = (name: string) => section.getByRole('button', { name, exact: true })
    const line = section.locator('.start-result')
    await inboxTab(section, 'start').focus()
    // The refresh, the menu, «all» and the card's own link stand before the first press.
    await expect(async () => {
      await page.keyboard.press('Tab')
      await expect(named(words.one)).toBeFocused({ timeout: 50 })
    }).toPass({ intervals: [0] })
    await page.keyboard.press('Enter')
    await expect(line).toHaveText(words.started)
    await expect(rows.first()).toBeFocused()
    await expect(rows.first()).toHaveAttribute('data-start-hold', 'MAIN-502')
    expect(writes).toEqual([{ id: 'MAIN-501', start: { when: 'now' } }])
    // The next one is two steps on, its card and its press.
    await page.keyboard.press('Tab')
    await page.keyboard.press('Tab')
    await expect(named(words.next)).toBeFocused()
    await page.screenshot({ path: info.outputPath(`start-next-${width}-${locale}.png`) })

    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Shift+Tab')
    await expect(named(words.all(19))).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(section.getByText(words.ask, { exact: true })).toBeVisible()
    expect(writes).toHaveLength(1)
    await page.keyboard.press('Tab')
    await expect(named(words.confirm)).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(line).toHaveText(words.part)
    await expect(line).toBeFocused()
    expect(writes).toHaveLength(20)
    await expect(rows).toHaveCount(1)
    await expect(rows.locator('[data-row-why]')).not.toBeEmpty()
    await page.screenshot({ path: info.outputPath(`start-refused-${width}-${locale}.png`) })

    await page.keyboard.press('Tab')
    await page.keyboard.press('Tab')
    await page.keyboard.press('Enter')
    await expect(rows).toHaveCount(0)
    await expect(line).toBeFocused()
    expect(writes.at(-1)).toEqual({ id: REFUSED, start: { when: 'now' } })
    await expect(inboxTab(section, 'start')).toHaveAttribute('aria-selected', 'true')
    await inboxTab(section, 'answer').click()
    await expect(inboxTab(section, 'start')).toHaveCount(0)
  })
}

test('a key held down, or pressed twice, starts the one goal it was pressed on', async ({
  page,
}) => {
  const { rows, section, writes } = await openStarts(page, 'ru', 1440)
  await section.getByRole('button', { name: WORDS.ru.one, exact: true }).focus()
  await page.keyboard.down('Enter')
  await expect(rows).toHaveCount(19)
  // Every `down` after the first is the key repeating, as a held key does.
  for (let repeat = 0; repeat < 5; repeat += 1) await page.keyboard.down('Enter')
  await page.keyboard.up('Enter')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Space')
  await expect(rows.first()).toBeFocused()
  await expect(rows).toHaveCount(19)
  expect(writes).toHaveLength(1)
})

test('a resting pointer starts nothing when a row above is started in another window', async ({
  page,
}) => {
  const { leave, rows, section, writes } = await openStarts(page, 'ru', 1440)
  const second = present(await rows.nth(1).getByRole('button').boundingBox(), 'press')
  const at = { x: second.x + second.width / 2, y: second.y + second.height / 2 }
  await page.mouse.move(at.x - 4, at.y)
  await page.mouse.move(at.x, at.y)
  leave('MAIN-501')
  await page.evaluate(() => {
    window.dispatchEvent(new StorageEvent('storage', { key: 'valkama:question-write' }))
  })
  await expect(rows).toHaveCount(19)
  await expect(rows.nth(1)).toHaveAttribute('data-start-hold', 'MAIN-503')
  await page.mouse.down()
  await page.mouse.up()
  await expect(section.locator('.start-result')).toHaveCount(0)
  expect(writes).toEqual([])
  // Moved over the row that stands there now, the pointer starts it.
  await page.mouse.move(at.x + 4, at.y)
  await page.mouse.down()
  await page.mouse.up()
  await expect(rows).toHaveCount(18)
  expect(writes).toEqual([{ id: 'MAIN-503', start: { when: 'now' } }])
})

test('a second press of a pointer that has not moved starts nothing that came up under it', async ({
  page,
}) => {
  const { rows, writes } = await openStarts(page, 'ru', 1440)
  const first = present(await rows.first().getByRole('button').boundingBox(), 'press')
  await page.mouse.move(first.x + first.width / 2, first.y + first.height / 2)
  for (const left of [19, 19]) {
    await page.mouse.down()
    await page.mouse.up()
    await expect(rows).toHaveCount(left)
  }
  expect(writes).toHaveLength(1)
  // Moved to, the same place starts what stands there now.
  await page.mouse.move(first.x + 4, first.y + 4)
  await page.mouse.move(first.x + first.width / 2, first.y + first.height / 2)
  await page.mouse.down()
  await page.mouse.up()
  await expect(rows).toHaveCount(18)
  expect(writes).toHaveLength(2)
})
