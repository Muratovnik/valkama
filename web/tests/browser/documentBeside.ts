import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { aCardAsking, LINK } from './documentBackend.ts'
import { firstOnShow, openRequests } from './inboxPage.ts'
import { requestedShot, shotsRequested } from './keptShots.ts'

/** What the journeys of a document beside what it was opened from measure and press. */

export const WINDOW = { width: 1500, height: 900 }
export const CARD_TITLE = /^Valkama platform execution/u

export function readingTabs(page: Page) {
  const tabs = page.getByRole('tablist', { name: 'Open tabs' })
  return {
    card: tabs.getByRole('tab', { name: /MAIN-264/u }),
    plan: tabs.getByRole('tab', { name: /docs\/plan\.md/u }),
  }
}

/** The pane, by the name it is announced with. */
export function paneOf(page: Page) {
  const pane = page.getByRole('region', { name: /^Document: / })
  return {
    pane,
    body: pane.locator('.document-body'),
    title: pane.locator('.overlay-header-name'),
    target: pane.locator('.document-block.is-target'),
    // The workspace sizes its left pane. A dialog sizes or folds its document.
    edge: page.getByRole('separator', { name: /^(?:Document(?: width$|: )|Left pane width)/u }),
    close: pane.getByRole('button', { name: 'Close the document' }),
  }
}

/** A shot a person asked for (`requestedShot`), taken with whatever was moving at rest. */
export async function shot(page: Page, name: string) {
  if (!shotsRequested()) return
  await page.waitForFunction(() =>
    document.getAnimations().every(({ playState }) => playState !== 'running'),
  )
  await requestedShot(page, name)
}

export async function settled(surface: Locator) {
  await expect(surface).toHaveCSS('transform', 'none')
}

/** Every box is measured against the window it must stay inside. */
export async function inWindow(page: Page, target: Locator) {
  const box = await target.boundingBox()
  const { width } = page.viewportSize() ?? WINDOW
  expect(box?.x).toBeGreaterThanOrEqual(0)
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width)
  return box
}

export async function expectWidth(page: Page, target: Locator, width: number) {
  const box = await inWindow(page, target)
  expect(box?.width).toBe(width)
}

/** Stop at the first control before the reader, including an unexpected stop outside the card. */
export async function tabBackThrough(page: Page, pane: Locator) {
  for (let press = 0; press < 40 && (await pane.locator(':focus').count()); press++) {
    await page.keyboard.press('Shift+Tab')
  }
}

/**
 * The first block whose top is in view, and how far under the scroller's edge it stands:
 * the place the reader is at, to the pixel that rounding leaves, whichever host draws it.
 */
export const leading = (scroller: Locator) =>
  scroller.evaluate((node) => {
    const top = node.getBoundingClientRect().top
    const blocks = [...node.querySelectorAll<HTMLElement>('.document-block')]
    const block = blocks.find((each) => each.getBoundingClientRect().top >= top - 1)
    return {
      text: block?.textContent,
      below: Math.round((block?.getBoundingClientRect().top ?? 0) - top),
    }
  })

/** The same block, at most a pixel away from where it stood. */
export async function samePlace(scroller: Locator, before: Awaited<ReturnType<typeof leading>>) {
  expect(before.text).toBeTruthy()
  await expect
    .poll(async () => {
      const now = await leading(scroller)
      return now.text === before.text && Math.abs(now.below - before.below) <= 1
    })
    .toBe(true)
}

/**
 * «Needs my answer» on its question, with the card left: the link is the one in the question's own
 * words, since what its task has come to can name documents as well.
 */
export async function openTheQuestion(page: Page, width = WINDOW.width) {
  await page.setViewportSize({ width, height: WINDOW.height })
  const { drawer, requests } = await aCardAsking(page, `Read \`${LINK}\` first.`)
  await page.keyboard.press('Escape')
  await expect(drawer).toHaveCount(0)
  const section = await firstOnShow(await openRequests(page))
  const link = section.locator('.request-prompt .rich-reference').first()
  return { section, link, requests }
}

export async function openBesideCard(page: Page, prompt = `Read \`${LINK}\` first.`) {
  await page.setViewportSize(WINDOW)
  const { drawer, comment } = await aCardAsking(page, prompt)
  return { drawer, comment }
}
