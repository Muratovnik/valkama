import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { shot } from './boardPage.ts'
import { installDocuments, LINK, linkIn } from './documentBackend.ts'
import { openCard } from './editorPage.ts'
import { copiedTexts } from './pageClipboard.ts'
import { planningSpace, workItemRef } from './planningFixtures.ts'
import { test } from './test.ts'
import { reply, root } from './threadFixtures.ts'

/**
 * A passage selected in a plan, a description or a comment: the remark about it reaches a task
 * with the passage quoted and a link to it, and the link finds the passage again or says that
 * the text has changed.
 */

const OWN = workItemRef.reference
const PASSAGE = 'The block an anchor lands on, far enough down that landing on it has to scroll.'
const DESCRIPTION = 'Deliver the exact project slice.\n\nKeep the two exports apart until June.'
const task = (number: number, source: string, category: string, claim = '') => ({
  work_item_id: `00000000-0000-4000-8000-000000000${number}`,
  planning_space_id: planningSpace.planning_space_id,
  reference: `MAIN-${number}`,
  title: `Task ${number}`,
  state: { key: category, name: category === 'active' ? 'Doing' : 'Ready', category },
  claim_ref: claim,
  source,
})

interface Served {
  found?: object[]
  leading?: object[]
}

async function open(page: Page, width: number, { found = [], leading = [] }: Served = {}) {
  await page.setViewportSize({ width, height: 900 })
  const sent: Record<string, unknown>[] = []
  const opened = await openCard(page, async () => {
    await installDocuments(page)
    await page.route('**/api/planning/search?*', (route) => {
      const asked = new URL(route.request().url()).searchParams
      const exact = asked.get('exact') === 'true'
      // The server takes a switch as `true` or `false` and refuses any other word for one.
      if (asked.get('open') !== 'true' || (asked.has('exact') && !exact))
        return route.fulfill({ status: 400, json: { error: { code: 'invalid_request' } } })
      return route.fulfill({
        json: {
          interface_version: 'valkama-planning-api',
          work_items: exact ? leading : found,
        },
      })
    })
    page.on('request', (request) => {
      if (request.url().endsWith('/api/planning/work-item/comment'))
        sent.push(request.postDataJSON() as Record<string, unknown>)
    })
  })
  const { item } = opened.backend
  item.description = `${DESCRIPTION}\n\nThe plan is [here](${LINK}).`
  item.comments.push(root(1, 'The export leaves out step claims.'), reply(2, 1, 'Only the claims.'))
  await page.reload()
  await expect(opened.drawer).toHaveCSS('transform', 'none')
  return { ...opened, item, sent, bar: page.getByRole('toolbar', { name: 'Selected text' }) }
}

/** The paragraph's words as a person selects them: three presses on it. */
async function selectParagraph(paragraph: Locator) {
  await paragraph.scrollIntoViewIfNeeded()
  await paragraph.click({ clickCount: 3, position: { x: 12, y: 8 } })
}

async function openPlan(page: Page, drawer: Locator) {
  await linkIn(drawer, LINK).click()
  const plan = page.getByRole('region', { name: /^Document: / }).or(page.getByRole('dialog'))
  const passage = plan.getByText(PASSAGE, { exact: true })
  await expect(passage).toBeInViewport()
  return { passage, plan }
}

/** The text painted as the place a link led to. */
const painted = (page: Page) =>
  page.evaluate(() =>
    [...(CSS.highlights.get('text-place') ?? [])].map((range) =>
      range instanceof Range ? range.toString() : '',
    ),
  )
const inside = async (page: Page, box: Locator) => {
  const { height, width } = page.viewportSize() ?? { height: 0, width: 0 }
  const at = await box.boundingBox()
  expect(at).not.toBeNull()
  expect(at?.x).toBeGreaterThanOrEqual(0)
  expect((at?.x ?? 0) + (at?.width ?? 0)).toBeLessThanOrEqual(width)
  expect((at?.y ?? 0) + (at?.height ?? 0)).toBeLessThanOrEqual(height)
}

for (const width of [1440, 390]) {
  test(`at ${width}px a remark on a passage of a plan goes to the task at work on its section and tells the others`, async ({
    page,
  }, info) => {
    const { bar, drawer, sent } = await open(page, width, {
      leading: [
        task(311, 'docs/plan.md#kb:plan-head', 'active'),
        task(312, LINK, 'ready'),
        task(313, LINK, 'active', 'claude (session 019a2b3c-4d5e)'),
        task(314, '', 'active'),
      ],
    })
    const { passage, plan } = await openPlan(page, drawer)
    await selectParagraph(passage)
    await expect(bar).toBeVisible()
    await inside(page, bar)
    const pane = await plan.boundingBox()
    const stands = await bar.boundingBox()
    expect(pane).not.toBeNull()
    expect(stands?.x, 'over the pane beside').toBeGreaterThanOrEqual(pane?.x ?? 0)
    await page.screenshot(shot(info, `plan-bar-${width}.png`))
    await bar.getByRole('button', { name: 'Leave a remark' }).click()
    const form = page.getByRole('dialog', { name: 'Remark on the document' })
    await expect(form.getByText(PASSAGE)).toBeVisible()
    await expect(form.getByRole('combobox', { name: 'Task' })).toHaveValue('MAIN-313 · Task 313')
    await expect(
      form.getByText('Those working on MAIN-312, MAIN-311 will hear of it too.'),
    ).toBeVisible()
    await form.getByRole('textbox', { name: 'Remark' }).fill('Say how far down.')
    await page.screenshot(shot(info, `plan-form-${width}.png`))
    await form.getByRole('button', { name: 'Send to the task' }).click()
    await expect(form).toBeHidden()
    await expect(plan.getByRole('status').first()).toContainText('The remark is in MAIN-313')
    await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).not.toBe('BODY')
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({
      id: task(313, '', '').work_item_id,
      mentions: ['MAIN-312', 'MAIN-311'],
    })
    const body = String(sent[0].body)
    expect(body).toContain(`> ${PASSAGE}`)
    expect(body).toContain(`](${LINK}:~:text=`)
    expect(body.endsWith('Say how far down.')).toBe(true)
  })

  test(`at ${width}px a passage of the description is quoted into a comment, and one of a reply into the reply to it`, async ({
    page,
  }, info) => {
    const { bar, comment, drawer, sent } = await open(page, width)
    await selectParagraph(
      drawer.getByText('Keep the two exports apart until June.', { exact: true }),
    )
    await expect(bar).toBeVisible()
    await inside(page, bar)
    await page.screenshot(shot(info, `card-bar-${width}.png`))
    await bar.getByRole('button', { name: 'Comment' }).click()
    await expect(comment).toBeFocused()
    await expect(comment).toHaveValue(
      /^> Keep the two exports apart until June\.\n>\n> \[Description of MAIN-264\]\(\/open\/MAIN-264#description:~:text=.*\)\n\n$/u,
    )
    await page.keyboard.type('Why June?')
    await page.screenshot(shot(info, `card-quote-${width}.png`))
    await selectParagraph(drawer.getByText('Only the claims.', { exact: true }))
    await bar.getByRole('button', { name: 'Reply' }).click()
    const answer = drawer.locator('.thread-replies').getByRole('textbox')
    await expect(answer).toBeFocused()
    await expect(answer).toHaveValue(
      /^> Only the claims\.\n[\s\S]*\(\/open\/MAIN-264#comment-2:~:text=/u,
    )
    await page.keyboard.type('And the steps?')
    await page.keyboard.press('Control+Enter')
    await expect.poll(() => sent.length).toBe(1)
    expect(sent[0]).toMatchObject({ reply_to: 2 })
    expect(String(sent[0].body)).toMatch(/\n\nAnd the steps\?$/u)
  })
}

test('a section nobody works on asks which task takes the remark, and any open one is found', async ({
  page,
}, info) => {
  const { drawer, sent } = await open(page, 1440, { found: [task(320, '', 'ready')] })
  const { plan } = await openPlan(page, drawer)
  await plan.getByRole('button', { name: 'Leave a remark' }).click()
  const form = page.getByRole('dialog', { name: 'Remark on the document' })
  await expect(form.getByText(/No open task works on this section/u)).toBeVisible()
  await form.getByRole('textbox', { name: 'Remark' }).fill('Who takes this?')
  const send = form.getByRole('button', { name: 'Send to the task' })
  await expect(send).toBeDisabled()
  await form.getByRole('combobox', { name: 'Task' }).fill('Task')
  await page.getByRole('option', { name: /MAIN-320/u }).click()
  await page.screenshot(shot(info, 'plan-nobody-1440.png'))
  await send.click()
  await expect(form).toBeHidden()
  expect(sent[0]).toMatchObject({ id: task(320, '', '').work_item_id })
  expect(sent[0]).not.toHaveProperty('mentions')
  expect(String(sent[0].body)).toMatch(
    /^> \[docs\/plan\.md · The target\]\(docs\/plan\.md#kb:a7f3\)\n\n/u,
  )
})

test('a copied link leads back to the passage, and says so once the text has changed or gone', async ({
  page,
}, info) => {
  const { bar, drawer, item } = await open(page, 1440)
  await selectParagraph(drawer.getByText('Keep the two exports apart until June.', { exact: true }))
  await bar.getByRole('button', { name: 'Copy link' }).click()
  await expect(bar).toContainText('Link copied')
  await expect(bar).toBeHidden()
  const [link] = await copiedTexts(page)
  const follow = async (description: string) => {
    item.description = description
    item.comments = [root(30, `See ${link}`)]
    await page.reload()
    await drawer.getByRole('link', { name: /Description of MAIN-264/u }).click()
  }
  const kept = drawer.getByText('Keep the two exports apart until June.', { exact: true })
  await follow(DESCRIPTION)
  await expect(kept).toBeInViewport()
  await expect.poll(() => painted(page)).toEqual(['Keep the two exports apart until June.'])
  await page.screenshot(shot(info, 'followed-1440.png'))
  await follow(`${DESCRIPTION.replace('until June', 'for good')}\n\nThe end.`)
  await expect(drawer.getByText(/no longer here/u)).toBeVisible()
  expect(await painted(page)).toEqual([])
  expect(OWN).toBe(item.reference)
})

test('the bar stays away while the dialog it opened stands, so one Escape closes the dialog', async ({
  page,
}) => {
  const { bar, drawer } = await open(page, 1440)
  const { passage } = await openPlan(page, drawer)
  await selectParagraph(passage)
  await expect(bar).toBeVisible()
  await page.clock.install()
  await bar.getByRole('button', { name: 'Leave a remark' }).click()
  const form = page.getByRole('dialog', { name: 'Remark on the document' })
  await expect(form).toBeVisible()
  // The words stay selected under the dialog, and the bar waits for a selection to rest.
  await page.clock.runFor(1000)
  await expect(bar).toBeHidden()
  await page.keyboard.press('Escape')
  await expect(form).toBeHidden()
  await expect(passage).toBeVisible()
})

test('Escape puts the bar away and leaves the card, and Tab goes from the text to the bar', async ({
  page,
}) => {
  const { bar, drawer } = await open(page, 1440)
  await selectParagraph(drawer.getByText('Keep the two exports apart until June.', { exact: true }))
  await expect(bar).toBeVisible()
  await page.keyboard.press('Tab')
  await expect(bar.getByRole('button', { name: 'Comment' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(bar).toBeHidden()
  await expect(drawer).toBeVisible()
})
