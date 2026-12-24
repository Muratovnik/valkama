/**
 * A control a read disables while it waits takes the focus back once the read has failed, as
 * one a write disables does (DESIGN.md, «Accessibility»): Chrome takes focus off a control
 * disabled under it, to the page, and a failed read left it there. It stays disabled while it
 * waits, so a second press asks nothing more, and the next Tab goes where it went from it before.
 *
 * Read on a card's chain, whose Retry is hidden with its failure while the read waits; in
 * Settings, the Diagnostics' Check again; and on the rail, the lost connection's refresh, at a
 * desktop's two widths in both languages; and the Refresh of the panel a narrow rail opens
 * instead, which closes as focus leaves it, so the focus goes to the dot that opened it.
 * Each read held back by the test and failed as the server says. A refresh that brings the
 * connection back takes the control away, from the rail and from the narrow rail's panel, and
 * the focus it held goes to the rail's entry on show, ringed after a key and not after a press.
 */
import { expect } from '@playwright/test'
import type { Locator, Page, Route } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { openCard } from './editorPage.ts'
import { frames } from './frames.ts'
import {
  failRead,
  focusedByKey,
  heldWrites,
  onThePage,
  onwardFrom,
  pressHeld,
  tabGoesOn,
} from './heldWrite.ts'
import { spaceScope } from './planningFixtures.ts'
import { installStreamDouble } from './streamDouble.ts'
import { test } from './test.ts'

const WORDS = {
  en: {
    beside: /^Show .+ on the right$/u,
    chain: 'Relations',
    diagnostics: 'Diagnostics',
    retry: 'Retry',
  },
  ru: {
    beside: /^Показать .+ справа$/u,
    chain: 'Связи',
    diagnostics: 'Диагностика',
    retry: 'Повторить',
  },
} as const

/** A read the double answers as it does any. */
const answered = (route: Route) => route.fallback()

/** The ways a refresh is pressed: with Enter, a click, and a double click. */
const PRESSES = {
  'key': async (page: Page, control: Locator) => {
    await control.focus()
    await page.keyboard.press('Enter')
  },
  'pointer': (_page: Page, control: Locator) => control.click(),
  'double click': (_page: Page, control: Locator) => control.dblclick(),
}
type Press = keyof typeof PRESSES

/** The rail's entry on show, the space whose board it is, which the focus of a control the connection took away goes to. */
const entryOnShow = (page: Page) => page.locator('[data-nav-space="MAIN"]').getByRole('link')

/** The board with its stream delivered and then dropped: the rail says the connection is lost. */
async function lostConnection(page: Page) {
  await installBackend(page)
  const stream = await installStreamDouble(page)
  const read = page.waitForResponse((response) => response.url().includes('/api/planning?'))
  await page.goto(serializePlatformRoute({ module_id: 'planning', scope: spaceScope }))
  const response = await read
  await stream.deliver(await response.text())
  await stream.drop()
  const rail = page.locator('.nav-refresh')
  await expect(rail).toHaveAttribute('data-tone', 'warning')
  return rail
}

for (const width of [1440, 1024] as const)
  for (const lang of ['en', 'ru'] as const)
    test.describe(`a read held from the keyboard at ${String(width)} in ${lang}`, () => {
      test.use({ locale: lang === 'ru' ? 'ru-RU' : 'en-US' })
      const words = WORDS[lang]

      test.beforeEach(async ({ page }) => {
        await page.setViewportSize({ width, height: 900 })
        await page.emulateMedia({ reducedMotion: 'reduce' })
      })

      test('a chain’s Retry pressed with Enter has the focus back once its read fails again', async ({
        page,
      }) => {
        const { backend, drawer } = await openCard(page, () =>
          page.route('**/api/planning/work-item/chain?*', failRead),
        )
        backend.item.kind = 'goal'
        await page.reload()
        await expect(drawer).toHaveCSS('transform', 'none')
        // Retry ends the card's tab order. The divider gives Tab a destination on the page.
        await page
          .getByRole('button', {
            name: lang === 'ru' ? 'Расположить выбранную вкладку' : 'Arrange the selected tab',
          })
          .click()
        await page.getByRole('menuitem', { name: words.beside }).click()
        await drawer.getByRole('tab', { name: words.chain, exact: true }).click()
        const failure = drawer.locator('.chain-failure')
        const retry = failure.getByRole('button')
        const { release, sent } = await heldWrites(
          page,
          '/api/planning/work-item/chain?*',
          failRead,
          true,
        )
        const onward = await onwardFrom(page, retry)
        await retry.focus()
        await page.keyboard.press('Enter')
        // The failure and its Retry give way to the wait for as long as the read waits, and the
        // focus waits in the card around them, where the second press starts nothing.
        await expect(failure).toBeHidden()
        await expect(drawer.locator(':focus')).toHaveCount(1)
        await page.keyboard.press('Enter')
        expect(sent).toHaveLength(1)

        release()
        await expect(failure).toBeVisible()
        await frames(drawer)
        await focusedByKey(retry)
        await tabGoesOn(page, onward)
        expect(sent).toHaveLength(1)
      })

      test('Check again pressed with Enter has the focus back once the report fails', async ({
        page,
      }) => {
        await installBackend(page)
        await page.goto(serializePlatformRoute({ module_id: 'settings', scope: spaceScope }))
        await page.getByRole('tab', { name: words.diagnostics, exact: true }).click()
        const again = page.locator('.installation-health .health-head').getByRole('button')
        await expect(again).toBeEnabled()
        const { release, sent } = await heldWrites(page, '/api/doctor*', failRead, true)
        const onward = await pressHeld(page, again, 'Enter', sent)

        release()
        await expect(again).toBeEnabled()
        await frames(page.locator('.installation-health'))
        await focusedByKey(again)
        // The refusal stands between the check and what it found, with a Retry of its own.
        await tabGoesOn(page, words.retry)
        await tabGoesOn(page, onward)
        expect(sent).toHaveLength(1)
      })

      test('a lost connection’s refresh pressed with Enter has the focus back once it fails', async ({
        page,
      }) => {
        const rail = await lostConnection(page)
        const { release, sent } = await heldWrites(page, '/api/modules', failRead, true)
        const onward = await pressHeld(page, rail, 'Enter', sent)

        release()
        await expect(rail).toBeEnabled()
        await frames(rail)
        await focusedByKey(rail)
        await tabGoesOn(page, onward)
        expect(sent).toHaveLength(1)
      })

      for (const input of ['key', 'pointer', 'double click'] as const satisfies Press[])
        test(`a lost connection’s refresh by ${input} that brings it back gives the focus to the entry on show`, async ({
          page,
        }) => {
          const rail = await lostConnection(page)
          const entry = entryOnShow(page)
          const onward = await onwardFrom(page, entry)
          const { release, sent } = await heldWrites(page, '/api/modules', answered, true)
          await PRESSES[input](page, rail)
          await expect(rail).toBeDisabled()
          await onThePage(page)

          release()
          await expect(rail).toHaveCount(0)
          await frames(entry)
          await expect(entry).toBeFocused()
          expect(await entry.evaluate((node) => node.matches(':focus-visible'))).toBe(
            input === 'key',
          )
          await tabGoesOn(page, onward)
          expect(sent).toHaveLength(1)
        })
    })

for (const width of [390, 320] as const)
  for (const lang of ['en', 'ru'] as const)
    test.describe(`the narrow rail at ${String(width)} in ${lang}`, () => {
      test.use({ locale: lang === 'ru' ? 'ru-RU' : 'en-US' })

      test('its Refresh pressed with Enter has a clear focus ring beside the refusal', async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 844 })
        const rail = await lostConnection(page)
        await rail.click()
        const refresh = page.locator('.nav-tip-action')
        await expect(refresh).toBeVisible()
        const { release, sent } = await heldWrites(page, '/api/modules', failRead, true)
        // The panel's last control: a Tab from it leaves the panel, so the press is made here alone.
        await refresh.focus()
        await page.keyboard.press('Enter')
        // Disabled under focus, which left the panel and closed it: the focus waits in the bar.
        await expect(refresh).toHaveCount(0)
        await expect(rail).toBeDisabled()
        await expect(page.locator('.app-shell :focus')).toHaveCount(1)
        await page.keyboard.press('Enter')
        expect(sent).toHaveLength(1)

        release()
        // The dot that opened the panel has the focus, as after Escape.
        await frames(rail)
        await focusedByKey(rail)
        await expect(rail).toBeEnabled()
        expect(sent).toHaveLength(1)
        const notice = page.locator('.notice')
        await expect(notice).toBeVisible()
        const overlap = await rail.evaluate((node) => {
          const notice = document.querySelector('.notice')
          if (!notice) throw new Error('The refresh refusal must be visible.')
          const control = node.getBoundingClientRect()
          const box = notice.getBoundingClientRect()
          const { outlineWidth, outlineOffset } = getComputedStyle(node)
          const extent = Math.max(
            0,
            Number.parseFloat(outlineWidth) + Number.parseFloat(outlineOffset),
          )
          const x =
            Math.min(control.right + extent, box.right) - Math.max(control.left - extent, box.left)
          const y =
            Math.min(control.bottom + extent, box.bottom) - Math.max(control.top - extent, box.top)
          return { x, y, outlineWidth: Number.parseFloat(outlineWidth) }
        })
        expect(overlap.outlineWidth).toBeGreaterThan(0)
        expect(Math.min(overlap.x, overlap.y), JSON.stringify(overlap)).toBeLessThanOrEqual(0)
      })

      test('its Refresh that brings the connection back gives focus to the sections menu', async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 844 })
        const rail = await lostConnection(page)
        await rail.click()
        const refresh = page.locator('.nav-tip-action')
        await expect(refresh).toBeVisible()
        const { release, sent } = await heldWrites(page, '/api/modules', answered, true)
        await refresh.focus()
        await page.keyboard.press('Enter')
        await expect(refresh).toHaveCount(0)

        release()
        await expect(rail).toHaveCount(0)
        const entry = page.locator('.nav-head .nav-destinations')
        await frames(entry)
        await focusedByKey(entry)
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
        ).toBe(0)
        expect(sent).toHaveLength(1)
      })
    })
