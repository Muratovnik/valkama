import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { installBackend } from './backend.ts'
import { boardRoute } from './boardPage.ts'
import { LONG_TITLE, whole } from './cutFieldPage.ts'
import { quietPoint } from './hintFramesPage.ts'
import { copiedTexts, refuseClipboard } from './pageClipboard.ts'
import { blockedWorkItem, planningReadModel, workItemRef } from './planningFixtures.ts'
import { test } from './test.ts'
import { visibleCard } from './workspacePage.ts'

const timing = { state_since: '2026-02-05T10:17:00Z', last_activity_at: '2026-04-04T10:17:00Z' }

async function copiedLines(page: Page) {
  const values = await copiedTexts(page)
  return values.map((value) => value.replaceAll(/\s+/gu, ' '))
}

async function openWork(page: Page, view: string) {
  // Vue timestamps nested focus handlers. A frozen Date makes the same focusin
  // look older than the stack's listener when the tile has already heard it.
  await page.clock.install({ time: new Date('2026-04-08T10:17:00Z') })
  await installBackend(page, {
    space: (model) => ({
      ...model,
      work_items: planningReadModel.work_items.map((item) =>
        item.reference === workItemRef.reference
          ? { ...item, title: LONG_TITLE, timing }
          : { ...item, timing: { ...timing, last_activity_at: '2026-02-05T10:17:00Z' } },
      ),
    }),
  })
  await page.goto(boardRoute({ view, sort: 'waiting' }))
  const row = page.getByRole('row').filter({
    has: page.getByRole('button', { name: workItemRef.reference, exact: true }),
  })
  const age =
    view === 'list'
      ? row.locator(`time[datetime="${timing.state_since}"]`)
      : page.locator(`time[datetime="${timing.last_activity_at}"]`)
  await expect(age).toHaveCount(1)
  await age.scrollIntoViewIfNeeded()
  const scope = view === 'list' ? row : page
  const at = view === 'list' ? timing.state_since : timing.last_activity_at
  return scope.getByRole('button').filter({ has: page.locator(`time[datetime="${at}"]`) })
}

async function tabToTime(page: Page, time: Locator) {
  for (let step = 0; step < 20; step++) {
    await page.keyboard.press('Tab')
    if (await time.evaluate((element) => document.activeElement?.contains(element))) return
  }
  throw new Error('Tab did not reach the activity time')
}

const cardTime = (page: Page) =>
  visibleCard(page).locator(`time[datetime="${timing.last_activity_at}"]`)

for (const { locale, name, date, activity, state, copy, filter } of [
  {
    locale: 'ru-RU',
    name: /Последнее событие/,
    activity: 'Последнее событие 4 дн. назад',
    state: 'В состоянии 62 дн.',
    copy: 'Скопировать время',
    filter: 'Фильтр: метка',
    date: /04 апр\. 2026.*10:17/,
  },
  {
    locale: 'en-US',
    name: /Last activity/,
    activity: 'Last activity 4 d ago',
    state: 'In state for 62 d',
    copy: 'Copy times',
    filter: 'Filter: label',
    date: /Apr 04, 2026.*10:17 AM/,
  },
])
  test.describe(locale, () => {
    test.use({ locale, timezoneId: 'UTC' })

    test('opening the task still gives the exact local date on hover and Tab', async ({ page }) => {
      await openWork(page, 'kanban')
      await page.getByText(LONG_TITLE, { exact: true }).click()
      const time = cardTime(page)
      await time.hover()
      const hint = page.getByRole('tooltip').filter({ hasText: date })
      await expect(hint).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(hint).toBeHidden()
      await page.mouse.move(0, 0)
      await tabToTime(page, time)
      await expect(hint).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(hint).toBeHidden()
      await expect(page.getByRole('button', { name })).toBeFocused()
    })

    test('the time control follows the active tile without taking over Enter on the title', async ({
      page,
    }) => {
      const age = await openWork(page, 'kanban')
      const tile = (reference: string) =>
        page.getByRole('button', { name: new RegExp(`^${reference} `) })
      const first = tile(workItemRef.reference)
      const next = tile(blockedWorkItem.reference)
      await first.focus()
      await page.keyboard.press('ArrowDown')
      await expect(next).toBeFocused()
      await expect(first).toHaveAttribute('tabindex', '-1')
      await expect(age).toHaveAttribute('tabindex', '-1')
      await page.keyboard.press('ArrowUp')
      await expect(first).toBeFocused()
      await expect(age).toHaveAttribute('tabindex', '0')
      await expect(whole(page)).toHaveText(LONG_TITLE)
      await page.keyboard.press('Enter')
      await expect(cardTime(page)).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(cardTime(page)).toBeHidden()
      await expect(first).toBeFocused()
    })

    for (const { view, primary } of [
      { view: 'kanban', primary: activity },
      { view: 'list', primary: state },
    ]) {
      test(`${view} keeps both readings selectable with the keyboard`, async ({ page }) => {
        const age = await openWork(page, view)
        await expect(age).toHaveText(primary)
        const opener = page.getByRole('button', {
          name: new RegExp(`^${workItemRef.reference}( |$)`),
        })
        await opener.focus()
        for (const label of ['platform', 'phase-1']) {
          await page.keyboard.press('Tab')
          const button = page.getByRole('button', { name: `${filter} ${label}`, exact: true })
          await expect(button).toBeFocused()
        }
        await page.keyboard.press('Tab')
        await expect(age).toBeFocused()
        await page.keyboard.press('Enter')
        const panel = page.getByRole('dialog', { name: primary })
        const action = panel.getByRole('button', { name: copy })
        await expect(action).toBeFocused()
        await expect(panel).toContainText(state)
        await expect(panel).toContainText(activity)
        const expected = `${activity} ${state}`
        expect(await copiedTexts(page)).toEqual([])
        await page.keyboard.press('Control+c')
        await page.keyboard.press('Enter')
        await expect.poll(() => copiedLines(page)).toEqual([expected, expected])
        await refuseClipboard(page)
        await action.click()
        await expect(panel.getByRole('status')).toContainText(/Could not copy|Не удалось/)
        await page.keyboard.press('Escape')
        await expect(panel).toBeHidden()
        await expect(age).toBeFocused()
        await expect(visibleCard(page)).toHaveCount(0)
      })

      test(`${view} keeps the text under the pointer for selection and copying`, async ({
        page,
      }) => {
        const age = await openWork(page, view)
        await age.click()
        const panel = page.getByRole('dialog', { name: primary })
        const words = panel.getByText(activity, { exact: false })
        await words.hover()
        await words.click({ clickCount: 3, position: { x: 12, y: 24 } })
        await page.mouse.move(0, 0)
        expect(await copiedTexts(page)).toEqual([])
        await page.keyboard.press('Control+c')
        const lines = await copiedLines(page)
        expect(lines).toHaveLength(1)
        expect(lines[0]).toContain(state)
        await panel.getByRole('button', { name: copy }).click()
        await expect(panel.getByRole('status')).toHaveText(/Times copied|Время скопировано/)
        await expect(visibleCard(page)).toHaveCount(0)
      })

      test.describe(`phone ${view}`, () => {
        test.use({ hasTouch: true, viewport: { width: 390, height: 844 } })

        test('a tap on the time stays in the collection', async ({ page }) => {
          const age = await openWork(page, view)
          await age.tap()
          const panel = page.getByRole('dialog', { name: primary })
          await expect(panel).toBeInViewport({ ratio: 1 })
          await expect(panel).toContainText(state)
          await expect(panel).toContainText(activity)
          await page.keyboard.press('Escape')
          await expect(age).toBeFocused()
          await expect(visibleCard(page)).toHaveCount(0)
        })
      })
    }

    test.describe('phone', () => {
      test.use({ hasTouch: true, viewport: { width: 390, height: 844 } })

      test('in the card the exact date stays until dismissed', async ({ page }) => {
        await openWork(page, 'list')
        await page.getByRole('button', { name: workItemRef.reference, exact: true }).tap()
        const age = page.getByRole('button', { name })
        await cardTime(page).tap()
        const detail = page.getByRole('tooltip').filter({ hasText: date })
        await expect(detail).toBeInViewport({ ratio: 1 })
        await expect(age).toHaveAccessibleDescription(date)
        await expect(age).toHaveAttribute('aria-expanded', 'true')
        await page.keyboard.press('Escape')
        await expect(detail).toBeHidden()
        await expect(age).toBeFocused()
        await age.tap()
        await expect(detail).toBeVisible()
        const outside = await quietPoint(visibleCard(page))
        await page.touchscreen.tap(outside.x, outside.y)
        await expect(detail).toBeHidden()
        await expect(age).toHaveAttribute('aria-expanded', 'false')
      })
    })
  })
