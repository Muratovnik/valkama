/**
 * The way from a card to a session, in the real app with the plan's route answered: the
 * keyboard reaches every holder in reading order, a panel holds focus and Escape gives it
 * back, and each width and language keeps the place in view. `window.open` is recorded,
 * so no test starts anything outside the browser. A copy lands in the page's clipboard
 * (`pageClipboard.ts`); the test that reads one back from the system clipboard is in
 * `production-open-session-clipboard.spec.ts`.
 */
import AxeBuilder from '@axe-core/playwright'
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { shot } from './boardPage.ts'
import { conversations, workspaceConversation } from './conversationReading.ts'
import { frames, motionsEnded } from './frames.ts'
import {
  CRASHED,
  FOLDER_LINK,
  IN_DESKTOP,
  IN_TERMINAL,
  IN_VSCODE,
  LOST,
  openPlanFor,
  UNLINKED_SESSION,
} from './openSessionFixtures.ts'
import {
  cardOf,
  keysToOpening,
  nameIn,
  openCard,
  openedLinks,
  restOn,
  tabTo,
} from './openSessionPage.ts'
import { expectNoSilentClipping } from './overflow.ts'
import { globalScope } from './planningFixtures.ts'
import { separatorRoom } from './separators.ts'
import { test } from './test.ts'

const DESKTOP_LINK = 'claude://code/continue?session=local_1'

test('the keyboard goes from a name through its card and on, in reading order', async ({
  page,
}) => {
  await openCard(page)
  await tabTo(page, nameIn(page.locator('.drawer .card-holder')))
  await tabTo(page, nameIn(page.locator('.step-holder')))
  // The agents stand on their own tab, and the keyboard goes on from it into the panel.
  await page.locator('.drawer .inspector-tabs').getByRole('tab', { name: 'Agents 3' }).click()
  const heads = page.locator('.drawer .agents .agent-group-head')
  await expect(heads).toHaveCount(3)
  const parent = heads.first()
  const opening = await keysToOpening(parent, IN_VSCODE)
  // The card stands apart from the page, and the way out of it is on from the name.
  await page.keyboard.press('Tab')
  const child = nameIn(page.locator('.drawer .agents .agent-name'))
  await expect(child).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(nameIn(parent)).toBeFocused()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  await expect(opening).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Shift+Tab')
  await expect(nameIn(parent)).toBeFocused()
  await tabTo(page, nameIn(heads.nth(1)))
})

test('a session with one action opens on Enter or Space, and the result is said', async ({
  page,
}) => {
  await openCard(page)
  await page.locator('.drawer .inspector-tabs').getByRole('tab', { name: 'Agents 3' }).click()
  const desktop = page.locator('.drawer .agents .agent-group-head').nth(1)
  const opening = await keysToOpening(desktop, IN_DESKTOP)
  await page.keyboard.press('Enter')
  await expect.poll(() => openedLinks(page)).toEqual([DESKTOP_LINK])
  await expect(
    page.getByRole('status').getByText('Session First draft opened in Claude Desktop'),
  ).toBeVisible()
  await expect(opening).toBeFocused()

  await page.keyboard.press('Space')
  await expect.poll(() => openedLinks(page)).toEqual([DESKTOP_LINK, DESKTOP_LINK])
})

test('two steps stand in order, the second after the first, and focus goes with them', async ({
  page,
}) => {
  await openCard(page)
  const holder = page.locator('.drawer .card-holder')
  await keysToOpening(holder, IN_VSCODE)
  await page.keyboard.press('Enter')
  const panel = page.getByRole('dialog', { name: 'Open session' })
  const first = panel.getByRole('button', { name: 'Open the project window in VS Code' })
  const second = panel.getByRole('button', { name: 'Open the session in VS Code' })
  await expect(first).toBeFocused()
  await expect(second).toBeDisabled()
  expect(await openedLinks(page)).toEqual([])

  await page.keyboard.press('Enter')
  await expect(second).toBeFocused()
  await expect.poll(() => openedLinks(page)).toEqual([FOLDER_LINK])
  await expect(panel.locator('[role="status"]')).toContainText('Now open the session in it.')

  await page.keyboard.press('Enter')
  await expect(panel).toBeHidden()
  await expect
    .poll(() => openedLinks(page))
    .toEqual([FOLDER_LINK, `vscode://anthropic.claude-code/open?session=${IN_VSCODE}`])
  await expect(page.getByRole('status').filter({ hasText: /opened in VS Code$/ })).toHaveCount(1)
  // The button went with its card, so focus is back on the name that brought the card up.
  await expect(nameIn(holder)).toBeFocused()
})

for (const [always, editor, scheme] of [
  ['', 'VS Code', 'vscode'],
  ['cursor', 'Cursor', 'cursor'],
] as const) {
  test(`each terminal holder opens its own session in ${editor}`, async ({ page }) => {
    await openCard(page, { always })
    const links: string[] = []
    for (const [label, id] of [
      ['Running in a terminal', IN_TERMINAL],
      ['Held by a session silent for days', CRASHED],
    ] as const) {
      const row = page
        .getByRole('listitem')
        .filter({ has: page.getByRole('checkbox', { name: label, exact: true }) })
      const card = await restOn(row, id)
      await card.locator('button.open-action').click()
      const panel = page.getByRole('dialog', {
        name: /^(Open session|The session is running|Session status unknown)$/u,
      })
      await panel
        .getByRole('button', { name: `Open the project window in ${editor}`, exact: true })
        .click()
      await panel
        .getByRole('button', { name: `Open the session in ${editor}`, exact: true })
        .click()
      await expect(panel).toBeHidden()
      links.push(
        `${scheme}://file/C:/work/example-project`,
        `${scheme}://anthropic.claude-code/open?session=${id}`,
      )
      await expect.poll(() => openedLinks(page)).toEqual(links)
    }
  })
}

test('Escape closes the panel of a running session and gives focus back to its name', async ({
  page,
}) => {
  await openCard(page)
  const row = page.locator('.step-holder').filter({ hasText: 'Terminal run' })
  const opening = await keysToOpening(row, IN_TERMINAL)
  await expect(opening).toHaveText('Show what can be done')
  await page.keyboard.press('Enter')
  const panel = page.getByRole('dialog', { name: 'The session is running' })
  await expect(panel).toContainText('a second copy would write to the same session')
  await expect(panel).toContainText('See it in VS Code')
  const first = panel.getByRole('button', { name: 'Open the project window in VS Code' })
  await expect(first).toBeFocused()

  // The panel keeps Tab inside it while it stands.
  for (let presses = 0; presses < 5; presses += 1) {
    await page.keyboard.press('Tab')
    expect(await panel.evaluate((node) => node.contains(document.activeElement))).toBe(true)
  }
  await page.keyboard.press('Escape')
  await expect(panel).toBeHidden()
  await expect(nameIn(row)).toBeFocused()
  // The card it stood over is still there, and nothing ran.
  await expect(page.locator('.drawer .card-holder')).toBeVisible()
  expect(await openedLinks(page)).toEqual([])
})

test('a reason with nothing to press is reachable from the keyboard', async ({ page }) => {
  await openCard(page)
  const row = page.locator('.step-holder').filter({ hasText: 'Lost work' })
  await tabTo(page, nameIn(row))
  const card = cardOf(page, LOST)
  await expect(card.locator('.open-action-still')).toHaveText('not in client')
  const why = card.locator('.open-action-still .info-tip-trigger')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  await expect(why).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('tooltip')).toContainText('The client no longer has this session.')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('tooltip')).toBeHidden()
  await expect(why).toBeFocused()
})

test('with "always open in" on, the card says where and that the setting chose it', async ({
  page,
}) => {
  await openCard(page, { always: 'cursor' })
  const card = await restOn(page.locator('.drawer .card-holder'), IN_VSCODE)
  const opening = card.locator('button.open-action')
  await expect(opening).toHaveText('Open in Cursor')
  await expect(opening).toHaveAccessibleDescription(/by your setting/u)
})

test('on finished work whoever last held it is the way back to the session', async ({ page }) => {
  await openCard(page, { closed: true })
  const past = page.locator('.drawer .card-holder')
  await expect(past).toContainText('Previously responsible')
  await expect(nameIn(past)).toHaveText('First draft')
  const card = await restOn(past, IN_DESKTOP)
  await card.locator('button.open-action').click()
  await expect.poll(() => openedLinks(page)).toEqual([DESKTOP_LINK])
})

for (const locale of ['en', 'ru'] as const)
  test(`a holder stands as far from its separator as the words before it, in ${locale}`, async ({
    page,
  }) => {
    await openCard(page, { locale })
    const holders = page.locator('.drawer .step-holder')
    await expect(holders).toHaveCount(8)
    for (const line of await holders.all()) {
      const room = await separatorRoom(line)
      // «завершил ·» stood 3.6px from its dot and the holder 12px after it.
      expect(room?.separator).toBe('·')
      expect(Math.abs((room?.before ?? 0) - (room?.after ?? 99))).toBeLessThanOrEqual(0.5)
    }
  })

/** Where the words of a target stand, which a button's inset does not move. */
const wordsOf = (target: Locator) =>
  target.evaluate((node) => {
    const range = document.createRange()
    range.selectNodeContents(node)
    const { left, right } = range.getBoundingClientRect()
    return { left, right }
  })

for (const locale of ['en', 'ru'] as const)
  test(`the last holder of finished work starts where the head's other values do, in ${locale}`, async ({
    page,
  }) => {
    await openCard(page, { closed: true, locale })
    // The drawer has stopped sliding in, so the two readings below share one place.
    await expect(page.locator('.drawer')).toHaveCSS('transform', 'none')
    const name = await wordsOf(nameIn(page.locator('.drawer .card-holder-value')))
    const state = await page.locator('.drawer .card-facts .card-row-value').boundingBox()
    expect(name.left).toBeCloseTo(state?.x ?? 0, 0)
  })

test('the card with its holders passes the accessibility rules, panel open or not', async ({
  page,
}) => {
  await openCard(page)
  const rules = ['color-contrast', 'button-name', 'aria-allowed-attr']
  const card = await restOn(page.locator('.drawer .card-holder'), IN_VSCODE)
  // Contrast is read off what stands, and a fade is on its way there.
  await settled(page)
  const closed = await new AxeBuilder({ page })
    .include('.drawer')
    .include('.reference-preview')
    .withRules(rules)
    .analyze()
  expect(closed.violations).toEqual([])
  await card.locator('button.open-action').click()
  await expect(page.locator('.open-panel')).toBeVisible()
  await settled(page)
  const open = await new AxeBuilder({ page }).include('.open-panel').withRules(rules).analyze()
  expect(open.violations).toEqual([])
})

for (const { locale, panel } of conversations)
  for (const width of [1280, 390]) {
    test(`the card reads whole at ${width}px in ${locale}`, async ({ page }, info) => {
      await openCard(page, { locale, width })
      await expectNoSilentClipping(page, `card at ${width}px in ${locale}`)
      await page.screenshot(shot(info, `card-${locale}-${width}.png`))

      const holder = await restOn(page.locator('.drawer .card-holder'), IN_VSCODE)
      await expectNoSilentClipping(page, `session card at ${width}px in ${locale}`)
      await page.screenshot(shot(info, `session-card-${locale}-${width}.png`))
      await holder.locator('button.open-action').click()
      await expect(page.locator('.open-panel')).toBeVisible()
      await settled(page)
      await page.screenshot(shot(info, `panel-${locale}-${width}.png`))
      await page.keyboard.press('Escape')

      const steps = page.locator('.step-holder')
      const running = await restOn(steps.filter({ hasText: 'Terminal run' }), IN_TERMINAL)
      await running.locator('button.open-action').click()
      await expect(page.locator('.open-panel-why').first()).toBeVisible()
      await settled(page)
      await page.screenshot(shot(info, `running-${locale}-${width}.png`))
      await page.keyboard.press('Escape')

      const silent = await restOn(steps.filter({ hasText: 'Long silence' }), CRASHED)
      await silent.locator('button.open-action').click()
      await expect(page.locator('.open-panel-offer')).toBeVisible()
      await expectNoSilentClipping(page, `silent panel at ${width}px in ${locale}`)
      await settled(page)
      await page.screenshot(shot(info, `silent-${locale}-${width}.png`))
      await page.keyboard.press('Escape')

      const drawer = page.locator('.drawer')
      await drawer.getByRole('tab', { name: /^(Execution|Исполнение)$/u }).click()
      await expect(page.locator('.drawer .attempt-sessions .session-link')).toBeVisible()
      await expectNoSilentClipping(page, `attempts at ${width}px in ${locale}`)
      await page.screenshot(shot(info, `attempts-${locale}-${width}.png`))
      await drawer.getByRole('tab', { name: /^(Relations|Связи)$/u }).click()
      await expect(page.locator('.drawer .ref-value.session-link')).toBeVisible()
      await expectNoSilentClipping(page, `links at ${width}px in ${locale}`)
      await page.screenshot(shot(info, `links-${locale}-${width}.png`))
    })

    test(`"always open in" reads whole at ${width}px in ${locale}`, async ({ page }, info) => {
      await openCard(page, { always: 'vscode-insiders', locale, width })
      const card = await restOn(page.locator('.drawer .card-holder'), IN_VSCODE)
      await expect(card.locator('button.open-action')).toHaveText(
        locale === 'en' ? 'Open in VS Code Insiders' : 'Открыть в VS Code Insiders',
      )
      await expectNoSilentClipping(page, `always at ${width}px in ${locale}`)
      await page.screenshot(shot(info, `always-${locale}-${width}.png`))
    })

    test(`finished work reads whole at ${width}px in ${locale}`, async ({ page }, info) => {
      await openCard(page, { closed: true, locale, width })
      await expect(page.locator('.drawer .card-holder')).toContainText(
        locale === 'en' ? 'Previously responsible' : 'Ранее отвечал',
      )
      await expectNoSilentClipping(page, `finished at ${width}px in ${locale}`)
      await page.screenshot(shot(info, `finished-${locale}-${width}.png`))
    })

    test(`the session tab reads whole at ${width}px in ${locale}`, async ({ page }, info) => {
      await page.setViewportSize({ width, height: 800 })
      await page.addInitScript((value) => localStorage.setItem('valkama-locale', value), locale)
      await installBackend(page, { openPlan: openPlanFor })
      await page.goto(
        serializePlatformRoute({
          module_id: 'sessions',
          scope: globalScope,
          entity: { kind: 'session', session_id: UNLINKED_SESSION, client_family: 'claude' },
        }),
      )
      const reader = workspaceConversation(page, panel)
      const action = reader.locator('button.open-action')
      await expect(action).toHaveAttribute('aria-label', /Claude Desktop/u)
      await settled(page)
      await page.screenshot(shot(info, `session-${locale}-${width}.png`))
      await expect(action).toBeVisible()
    })
  }

for (const colorScheme of ['dark', 'light'] as const)
  for (const width of [1280, 390])
    test(`a forced palette paints every holder at ${width}px, ${colorScheme}`, async ({
      page,
    }, info) => {
      await page.emulateMedia({ colorScheme, forcedColors: 'active' })
      await openCard(page, { width })
      await page.screenshot(shot(info, `forced-${colorScheme}-${width}.png`))
      const steps = page.locator('.step-holder')
      const holder = page.locator('.drawer .card-holder')
      for (const control of [nameIn(holder), nameIn(steps.filter({ hasText: 'Lost work' }))])
        expect(await paintedPixels(page, control)).toBeGreaterThan(40)
      const card = await restOn(holder, IN_VSCODE)
      const opening = card.locator('button.open-action')
      expect(await paintedPixels(page, opening)).toBeGreaterThan(40)
      await opening.click()
      await expect(page.locator('.open-panel')).toBeVisible()
      await settled(page)
      await page.screenshot(shot(info, `forced-panel-${colorScheme}-${width}.png`))
      await page.keyboard.press('Escape')
      const silent = await restOn(steps.filter({ hasText: 'Long silence' }), CRASHED)
      await silent.locator('button.open-action').click()
      const resume = page.locator('.open-panel-resume')
      await expect(resume).toBeVisible()
      await settled(page)
      await page.screenshot(shot(info, `forced-silent-${colorScheme}-${width}.png`))
      expect(await paintedPixels(page, resume)).toBeGreaterThan(40)
    })

/**
 * Waits until what a shot or a contrast rule reads has stopped moving: an overlay is in
 * the document a frame before its fade starts, and a shot in that frame has no overlay.
 */
async function settled(page: Page): Promise<void> {
  const body = page.locator('body')
  await frames(body)
  await motionsEnded(body)
}

/**
 * How many pixels of a control are not its ground, in the picture itself: a forced
 * palette can clear what a computed style still reports. Read on a blank page, since the
 * app's own policy refuses an image from data.
 */
async function paintedPixels(page: Page, control: Locator): Promise<number> {
  const picture = await control.screenshot()
  const png = picture.toString('base64')
  const blank = await page.context().newPage()
  const count = await blank.evaluate(async (source) => {
    const picture = new Image()
    picture.src = `data:image/png;base64,${source}`
    await picture.decode()
    const surface = new OffscreenCanvas(picture.width, picture.height)
    const paint = surface.getContext('2d')
    paint?.drawImage(picture, 0, 0)
    const { data } = paint?.getImageData(0, 0, picture.width, picture.height) ?? { data: [] }
    let different = 0
    for (let at = 0; at < data.length; at += 4)
      if (
        Math.abs((data[at] ?? 0) - (data[0] ?? 0)) +
          Math.abs((data[at + 1] ?? 0) - (data[1] ?? 0)) +
          Math.abs((data[at + 2] ?? 0) - (data[2] ?? 0)) >
        96
      )
        different += 1
    return different
  }, png)
  await blank.close()
  return count
}
