/**
 * «Decided» in the built app: an earlier decision is found by the words of the answer it was
 * given, says whose task it was for and that another answer took its place, and leads to that
 * task; on a phone the field and the way to the task are there without a sideways scroll.
 */
import { expect } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { inboxTab, leaveQuestion, requestsSection } from './inboxPage.ts'
import { requestedShot } from './keptShots.ts'
import { expectNoSilentClipping } from './overflow.ts'
import { globalScope, workItemRef } from './planningFixtures.ts'
import { asked, installQuestions, question, routeField } from './questionBackend.ts'
import { installStreamDouble } from './streamDouble.ts'
import { test } from './test.ts'

const given = {
  status: 'answered',
  answered_by: 'user',
  by_person: true,
  resolved_at: '2026-10-24T10:05:00Z',
} as const
const replaced = question({
  ...given,
  request_id: '99999991-9999-4999-8999-999999999999',
  prompt: 'Where do old comments go?',
  fields: [routeField],
  answers: { route: 'drop' },
  own: {},
  field_notes: {},
  note: 'Nobody reads them.',
  answer_version: 2,
  history: [
    {
      version: 1,
      answers: { route: 'keep' },
      own: {},
      field_notes: {},
      note: 'Auditors may ask.',
      answered_by: 'user',
      by_person: true,
      answered_at: '2026-10-20T09:00:00Z',
    },
  ],
})
const other = question({
  ...given,
  request_id: '99999992-9999-4999-8999-999999999999',
  prompt: 'Which paper for the labels?',
  fields: [routeField],
  answers: { route: 'move' },
})

for (const [width, locale] of [
  [1440, 'en'],
  [390, 'ru'],
] as const) {
  test(`an earlier decision is found with what replaced it, at ${width}px in ${locale}`, async ({
    page,
  }) => {
    await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
    await page.setViewportSize({ width, height: 900 })
    await installBackend(page)
    await installStreamDouble(page)
    await installQuestions(page, [asked(), structuredClone(replaced), structuredClone(other)])
    await page.goto(serializePlatformRoute({ module_id: 'requests', scope: globalScope }))
    const section = requestsSection(page)
    await leaveQuestion(section)
    await inboxTab(section, 'decided').click()
    const rows = section.locator('[data-decided]')
    await expect(rows).toHaveCount(2)

    await section.getByRole('searchbox').fill('Auditors')
    await expect(rows).toHaveCount(1)
    await expect(rows.locator('.request-reply')).toContainText('Nobody reads them.')
    const old = rows.locator('.request-history-version')
    await expect(old).toContainText('Auditors may ask.')
    await expect(old).toContainText(locale === 'ru' ? 'заменён' : 'replaced')
    // The keyboard is still in the field, whatever landed under it.
    await expect(section.getByRole('searchbox')).toBeFocused()
    expect(await section.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0)
    await expectNoSilentClipping(page, `The decisions at ${width}`)
    await requestedShot(page, `requests-decided-${width}-${locale}`)

    await rows
      .getByRole('link', { name: new RegExp(workItemRef.reference, 'u') })
      .first()
      .click()
    await expect(page.locator('[data-workspace-card]:visible')).toContainText(workItemRef.reference)
    await page.goBack()
    // The words outlive the visit.
    await expect(section.getByRole('searchbox')).toHaveValue('Auditors')
    await expect(rows).toHaveCount(1)
  })
}
