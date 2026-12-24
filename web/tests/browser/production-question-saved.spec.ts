import { expect } from '@playwright/test'
import type { Locator } from '@playwright/test'

import { firstOnShow, requestsRow } from './inboxPage.ts'
import { ofPurpose, openKinds } from './questionKindsPage.ts'
import { test } from './test.ts'
import { putOffPress } from './untilChoice.ts'

const title = 'Settings accessibility'
const names = ['Keyboard focus', 'Hint contrast', 'Switch name', 'Link target']
const options = names.map((label, index) => ({ id: `row${index}`, label, recommended: true }))
function group() {
  const entry = ofPurpose('triage', {
    title,
    prompt: 'Group of 4 items: «Settings accessibility»',
    prompt_message: { key: 'group_asked', values: { title, count: 4 } },
  })
  entry.request.fields = entry.request.fields.map((field) =>
    field.id === 'items' ? { ...field, options } : field,
  )
  return entry
}
async function checkSaved(record: Locator, decision: string) {
  const reply = record.locator('.request-fold')
  await expect(reply).toContainText('Group of 4 items')
  await expect(record.getByText(title, { exact: true })).toHaveCount(1)
  await expect(reply.getByRole('status')).toContainText(/You answered.*Oct\s24/u)
  // How it was decided stands in place of the answer's own field, over the findings it took.
  await expect(reply.locator('[data-request-decision]')).toHaveText(decision)
  const selected = reply.getByRole('listitem')
  await expect(selected).toHaveCount(2)
  await expect(selected).toContainText(['Keyboard focus', 'Switch name'])
  await expect(reply).toContainText('Covered by this decision (2)')
  const outside = reply.getByRole('button', { name: 'Outside the group (2)' })
  await outside.press('Enter')
  await expect(selected).toHaveCount(4)
  await expect(selected).toContainText(names)
  await reply.getByRole('button', { name: 'Hide alternatives' }).click()
  await expect(selected).toHaveCount(2)
}

for (const [answer, decision, width] of [
  ['do', 'Approved: do (2)', 390],
  ['later', 'You decided otherwise: put off until March 1, 2099 (2) The agent proposed: do', 1280],
  ['drop', 'You decided otherwise: don’t do (2) The agent proposed: do', 390],
] as const) {
  test(`group records only the findings included in ${answer}`, async ({ page }) => {
    const entry = group()
    const { section, card, requests } = await openKinds(page, [entry], width)
    await page.setViewportSize({ width, height: 844 })
    await firstOnShow(section)
    const here = section.locator('.request-card')
    const boxes = here.locator('[data-findings]').getByRole('checkbox')
    await expect(boxes).toHaveCount(4)
    await boxes.nth(1).uncheck()
    await boxes.nth(3).uncheck()
    await send(here, answer)
    await checkSaved(here, decision)
    await here.locator('.request-header').getByRole('link').click()
    await checkSaved(card, decision)
    await page.reload()
    await checkSaved(card, decision)
    await requestsRow(page).click()
    // The section is where it was left: on the question answered, with none waiting.
    await checkSaved(here, decision)
    await expect(section.locator('[data-request-waiting]')).toHaveCount(0)
    expect(requests.writes).toHaveLength(1)
    expect(requests.writes[0]?.body).toMatchObject({
      id: entry.request.request_id,
      answers: { answer, items: ['row0', 'row2'] },
    })
  })
}

async function send(here: Locator, answer: string) {
  const button = (name: string) => here.getByRole('button', { name, exact: true })
  if (answer === 'do') return button('Approve: do (2)').click()
  if (answer === 'later') {
    await button('Put off').click()
    await here.getByLabel('Until a day').fill('2099-03-01')
    return putOffPress(here).click()
  }
  await button('Don’t do (2)').click()
  return button('Don’t do (2)').click()
}
