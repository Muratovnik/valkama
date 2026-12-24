/**
 * How many questions wait, on the window itself: in its title and on its icon. Two windows say
 * one number, and a question answered in either leaves both at once, with no poll between.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { asked, routeField, send } from './questionBackend.ts'
import { openQuestion } from './questionPage.ts'
import { test } from './test.ts'

const id = (index: number) => `77777777-7777-4777-8777-${String(index).padStart(12, '0')}`
const PLAIN = '/favicon.svg'

/** What the icon says, and whether the browser can draw it: null where it is the plain mark. */
const iconSays = (page: Page) =>
  page.evaluate(async (plain) => {
    const href = document.querySelector('link[rel="icon"]')?.getAttribute('href') ?? ''
    if (href === plain) return null
    const image = new Image()
    image.src = href
    await image.decode()
    const svg = decodeURIComponent(href.slice(href.indexOf(',') + 1))
    return new DOMParser().parseFromString(svg, 'image/svg+xml').querySelector('text')?.textContent
  }, PLAIN)

for (const width of [1440, 390] as const)
  test(`two windows count the same questions, and an answer in one leaves both at ${width}`, async ({
    page,
  }) => {
    const entries = [1, 2].map((index) =>
      asked({ request_id: id(index), title: `Block ${index}`, fields: [routeField] }),
    )
    const other = await page.context().newPage()
    for (const one of [page, other]) await one.setViewportSize({ width, height: 844 })
    const mine = await openQuestion(page, entries)
    await openQuestion(other, entries)
    for (const one of [page, other]) {
      await expect(one).toHaveTitle(/^\(2\) /u)
      await expect.poll(() => iconSays(one)).toBe('2')
    }
    for (const left of ['1', null]) {
      const card = mine.card.filter({ has: page.getByRole('radio') }).first()
      await card.getByRole('radio', { name: /^Move them/u }).check()
      await send(card).click()
      for (const one of [page, other]) {
        // Well under the poll that would bring it anyway.
        await expect.poll(() => iconSays(one), { timeout: 5000 }).toBe(left)
        await expect(one).toHaveTitle(left ? /^\(1\) /u : /^(?!\()/u)
      }
    }
    await other.close()
  })
