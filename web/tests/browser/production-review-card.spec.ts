/**
 * A task waiting for its review, on its card and in «Needs my answer».
 *
 * The owner's rules: the card begins with the review, what to check and the answers to it, and
 * says the evidence once, among the card's own facts; the question says nothing of its task but
 * what its asker wrote; and a return is written in place and goes with its
 * second press. The conditions of a task with no outcome start on the first screen.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { inboxTab } from './inboxPage.ts'
import { spaceScope, workItem, workItemRef } from './planningFixtures.ts'
import { ofPurpose, openKinds } from './questionKindsPage.ts'
import { openQuestion } from './questionPage.ts'
import { itemAnswer } from './servedAnswers.ts'
import { test } from './test.ts'

const PROMPT = 'Is the export ready to go out?'
const step = (n: number, text: string) => ({
  id: `00000000-0000-4000-8000-00000000090${n}`,
  text,
  done: true,
  claimed_by: '',
  done_by: 'codex (session 71aa0000)',
  by_previous_holder: false,
})
const checklist = [
  step(1, 'Every field of the export has a name'),
  step(2, 'A failed export keeps the previous file, whichever of the two formats was asked for'),
  step(3, 'The log names the file'),
]
const verification = {
  runs: [],
  conditions: Object.fromEntries(
    checklist.map(({ id }) => [id, { state: 'skipped' as const, reason: 'Read by eye' }]),
  ),
  unmentioned_paths: ['src/export.ts'],
  incomplete: false,
}
const LINES = {
  en: '0 of 3 checked by a run',
  ru: 'Проверено запуском 0 из 3',
}
const summary = { done: 'The export names each field. '.repeat(20), next: 'Nothing' }

/** The card's read answers with these fields over the fixture's. */
const serves = (page: Page, change: object) => () =>
  page.route('**/api/modules/planning/work-item?*', (route) => {
    const query = new URL(route.request().url()).searchParams
    const other = query.get('reference') !== workItemRef.reference || query.get('brief') === 'true'
    const json = itemAnswer(spaceScope, workItemRef, { ...workItem, ...change })
    return other ? route.fallback() : route.fulfill({ json })
  })
const review = () => ofPurpose('review', { prompt: PROMPT, prompt_message: null })
const top = async (one: Locator) => {
  const box = await one.boundingBox()
  return box?.y ?? Number.NaN
}
const fits = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)

for (const [width, height, locale] of [
  [1440, 900, 'ru'],
  [390, 844, 'ru'],
  [390, 844, 'en'],
] as const) {
  test.describe(`at ${width}px in ${locale}`, () => {
    test.use({ locale, viewport: { width, height } })

    test('the card of a task in review begins with the review, and says its evidence once under it', async ({
      page,
    }) => {
      const { drawer, card } = await openQuestion(
        page,
        [review()],
        serves(page, { checklist, verification, summary, description: 'Deliver it.' }),
      )
      const lead = drawer.locator('[data-review-lead]')
      await expect(lead.locator('.request-card')).toHaveCount(1)
      await expect(card).toHaveCount(1)
      const line = drawer.locator('[data-evidence-line]')
      await expect(line).toHaveText(LINES[locale])
      await expect(line).toBeVisible()
      const inOrder = await Promise.all(
        [
          lead.getByText(PROMPT, { exact: true }),
          lead.locator('[data-request-answers]'),
          drawer.getByText('Deliver it.', { exact: true }),
          line,
        ].map((one) => top(one)),
      )
      expect(inOrder).toEqual([...inOrder].sort((a, b) => a - b))
      expect(await fits(page)).toBe(true)
    })

    test('what is not closed stands over the answers of its review, and each leads to its place', async ({
      page,
    }) => {
      const open = {
        ...step(2, 'A failed export keeps the previous file'),
        done: false,
        done_by: '',
      }
      const { drawer } = await openQuestion(
        page,
        [review(), ofPurpose(null, { prompt: 'Which format comes first?', prompt_message: null })],
        serves(page, { checklist: [step(1, 'Every field has a name'), open], summary }),
      )
      const lead = drawer.locator('[data-review-lead]')
      const rows = lead.locator('[data-review-unfinished] [data-unfinished]')
      await expect(rows).toHaveCount(2)
      // On a phone the answers stick to the window's foot, over what is under it.
      await rows.last().scrollIntoViewIfNeeded()
      const heights = await rows.evaluateAll((all) =>
        all.map((row) => row.getBoundingClientRect().height),
      )
      // A phone's row is a finger's target.
      expect(Math.min(...heights)).toBeGreaterThanOrEqual(width > 390 ? 20 : 44)
      await page.screenshot({
        path: test.info().outputPath(`review-unfinished-${width}-${locale}.png`),
      })

      await rows.first().press('Enter')
      await expect(drawer.getByText(open.text, { exact: true }).last()).toBeInViewport()
      await expect(drawer.locator('label.step-text:focus')).toHaveText(open.text)
      await rows.last().press('Enter')
      const question = drawer.locator('.request-card').filter({
        hasText: 'Which format comes first?',
        hasNot: page.locator('[data-review-unfinished]'),
      })
      await expect(question).toHaveCount(1)
      await expect(question).toBeInViewport()
      await expect(question.locator(':focus')).toHaveCount(1)
      expect(await fits(page)).toBe(true)
    })

    test('the conditions of a task with no outcome start on the first screen, with no file count', async ({
      page,
    }) => {
      const { drawer } = await openQuestion(
        page,
        [],
        serves(page, {
          checklist,
          summary: null,
          description: 'One more line of the description.\n\n'.repeat(40),
          verification: { ...verification, unmentioned_paths: [] },
        }),
      )
      const first = drawer.getByRole('checkbox').first()
      await expect(first).toBeVisible()
      await expect(drawer.locator('[data-unnamed-files]')).toHaveCount(0)
      const conditions = await top(first)
      // How many of them a run checked is said once, in their heading.
      expect(conditions).toBeGreaterThan(await top(drawer.locator('[data-evidence-line]')))
      // A phone holds less: there the conditions follow the held description at once.
      expect(conditions).toBeLessThan(width > 390 ? height : 1.5 * height)
    })
  })
}

for (const width of [1280, 390] as const)
  test(`at ${width}px the list says only what was asked, and a return says what to fix`, async ({
    page,
  }) => {
    const { section, requests, show } = await openKinds(page, [ofPurpose(null), review()], width, {
      prepare: serves(page, { checklist, verification, summary }),
    })
    await inboxTab(section, 'accept').click()
    const one = await show(PROMPT)
    await expect(one.locator('[data-request-answers]')).toBeVisible()
    await expect(one.getByText('The export names each field.')).toHaveCount(0)
    await expect(one.locator('[data-evidence-line]')).toHaveCount(0)

    await one
      .locator('[data-request-answers]')
      .getByRole('button', { name: 'Return to work', exact: true })
      .click()
    const field = one.getByRole('textbox', { name: 'What to fix', exact: true })
    await expect(field).toBeFocused()
    const send = one.locator('.request-return-press').getByRole('button')
    await expect(send).toHaveText('Return to work')
    await expect(send).toBeDisabled()
    await expect(send).toHaveAccessibleDescription('Write what to fix.')
    const before = await top(send)
    await field.fill('The date is missing')
    await expect(send).toBeEnabled()
    // Nothing moves under the pointer that goes to the press.
    expect(await top(send)).toBe(before)
    await expect(one.getByRole('button', { name: 'Accept the result', exact: true })).toBeDisabled()
    expect(await fits(page)).toBe(true)
    expect(requests.writes).toHaveLength(0)
    await send.click()
    await expect
      .poll(() => requests.writes.map(({ body }) => [body.answers, body.note]))
      .toEqual([[{ answer: 'return' }, 'The date is missing']])
  })
