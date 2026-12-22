import { expect } from '@playwright/test'

import { inboxTab } from './inboxPage.ts'
import { IN_DESKTOP, openPlanFor } from './openSessionFixtures.ts'
import { openedLinks } from './openSessionPage.ts'
import { spaceScope, workItem, workItemRef } from './planningFixtures.ts'
import { ofPurpose, openKinds } from './questionKindsPage.ts'
import { itemAnswer } from './servedAnswers.ts'
import { test } from './test.ts'

test('opening a turn retries only its receipt and leaves manual acceptance to the reviewer', async ({
  page,
}) => {
  const review = ofPurpose('review')
  const receipts: unknown[] = []
  const turn = {
    event_id: 57,
    session: IN_DESKTOP,
    client: 'claude',
    at: '2026-03-10T12:00:00Z',
    reference: workItemRef.reference,
    task: 'Delivery check',
    title: 'Keep both channels',
    folder: 'sample',
    message: 'Both channels are kept.',
  }
  const done = 'The delivery log now keeps both channels.'
  const { section, requests, show } = await openKinds(page, [review], 390, {
    prepare: async () => {
      await page.route('**/api/modules/planning/work-item?*', (route) =>
        route.fulfill({
          json: itemAnswer(spaceScope, workItemRef, { ...workItem, summary: { done, next: '' } }),
        }),
      )
      await page.route('**/api/open-plan*', (route) =>
        route.fulfill({ json: openPlanFor(new URL(route.request().url()).searchParams) }),
      )
      await page.route('**/api/planning/turn-results*', (route) =>
        route.fulfill({ json: { items: receipts.length < 2 ? [turn] : [], has_more: false } }),
      )
      await page.route('**/api/planning/turn-results/opened', (route) => {
        receipts.push(route.request().postDataJSON())
        return route.fulfill({ status: receipts.length === 1 ? 503 : 200, json: { event_id: 57 } })
      })
    },
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await inboxTab(section, 'news').click()
  expect(receipts).toHaveLength(0)
  await section
    .getByRole('listitem')
    .filter({ hasText: 'Keep both channels' })
    .getByRole('button', { name: /^Open /u })
    .click()
  await expect.poll(() => openedLinks(page)).toEqual(['claude://code/continue?session=local_1'])
  expect(receipts).toHaveLength(0)
  await section.getByRole('button', { name: 'Mark as read' }).click()
  await expect(section.getByText('The read mark could not be saved.')).toBeVisible()
  await expect(section.getByText('Turn results without a read mark', { exact: true })).toBeVisible()
  await section.getByRole('button', { name: 'Retry', exact: true }).click()
  await expect(section.getByText('No unopened turn results.')).toBeVisible()
  const receipt = { event_id: 57, session: IN_DESKTOP }
  expect(receipts).toEqual([receipt, receipt])
  expect(await openedLinks(page)).toEqual(['claude://code/continue?session=local_1'])
  await inboxTab(section, 'accept').click()
  const question = await show('The review question')
  await expect(question.getByText(done).filter({ visible: true })).toBeInViewport()
  expect(requests.writes).toHaveLength(0)
  await question.getByRole('button', { name: 'Accept the result', exact: true }).press('Enter')
  await expect(question.locator('.request-state')).toContainText('You answered')
  expect(requests.writes).toMatchObject([
    {
      action: 'answer',
      body: {
        ...workItemRef.space_ref,
        id: review.request.request_id,
        answers: { answer: 'accept' },
      },
    },
  ])
})
