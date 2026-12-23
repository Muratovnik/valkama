/**
 * Twenty-six groups of findings, each with an agent's proposal, approved with one list in «Needs
 * my answer»: the four that are not to be done or are put off stand first with their names and
 * days, a row taken off stays unanswered, one refused stays named with its reason, and the press
 * that sends is in reach wherever the list is scrolled, by the mouse and by the keyboard alone.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { present } from '../support/present.ts'
import { inboxMenu, rowOf } from './inboxPage.ts'
import { groupProposing, ofPurpose, openKinds } from './questionKindsPage.ts'
import { test } from './test.ts'

const WORDS = {
  en: {
    open: 'Review recommendations',
    title: 'Proposed answers',
    accept: (n: number) => `Send answers: ${n}`,
    drop: 'Don’t do: 2',
    dropRow: 'Don’t do (3)',
    later: 'Put off: 2',
    laterRow: 'Put off until February 1, 2099',
    take: 'Take it on: 22',
    sent: (n: number) => `Sent: ${n} of ${n}.`,
    part: /^The server confirmed 25 of 26 on submission/u,
    conflict: 'This request changed or closed. Check its status.',
  },
  ru: {
    open: 'Посмотреть рекомендации',
    title: 'Ответы к отправке',
    accept: (n: number) => `Отправить ответы: ${n}`,
    drop: 'Не делать: 2',
    dropRow: 'Не делать (3)',
    later: 'Отложить: 2',
    laterRow: 'Отложить до 1 февраля 2099',
    take: 'Взять в работу: 22',
    sent: (n: number) => `Отправлено: ${n} из ${n}.`,
    part: /^При отправке сервер подтвердил 25 из 26/u,
    conflict: 'Запрос изменён или закрыт. Проверьте его статус.',
  },
} as const

const CASES = [
  { width: 1440, locale: 'ru' },
  { width: 1440, locale: 'en' },
  { width: 1024, locale: 'ru' },
  { width: 1024, locale: 'en' },
  { width: 390, locale: 'ru' },
  { width: 390, locale: 'en' },
] as const

const SPECIAL = new Map([
  [5, 'drop'],
  [11, 'later'],
  [16, 'drop'],
  [22, 'later'],
] as const)
/** Twenty-six groups, the four unusual ones lost among the rest. */
const groups = () =>
  Array.from({ length: 26 }, (_, index) => {
    const at = index + 1
    const change = {
      prompt: `Group ${at} question`,
      title: `Group ${at}: findings about the settings window and the way it is saved`,
      created_at: `2026-10-24T11:${String(at).padStart(2, '0')}:00Z`,
    }
    const answer = SPECIAL.get(at as 5)
    if (!answer) return ofPurpose('triage', change)
    return groupProposing(answer, change, answer === 'later' ? '2099-02-01' : '')
  })

async function openGroups(page: Page, locale: 'en' | 'ru', width: number) {
  await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
  const entries = groups()
  const opened = await openKinds(page, entries, width)
  const list = opened.section.getByRole('region', { name: WORDS[locale].title })
  return { ...opened, entries, list }
}
const part = (list: Locator, name: string) => list.locator(`[data-section="${name}"]`)
async function titlesIn(section: Locator) {
  const names = await section.locator('label').allInnerTexts()
  return names.map((text) => /Group \d+/u.exec(text)?.[0])
}

for (const { width, locale } of CASES) {
  const words = WORDS[locale]

  test(`at ${width}px in ${locale} twenty-six groups are approved in three presses, the four unusual ones first`, async ({
    page,
  }, testInfo) => {
    const { section, requests, list } = await openGroups(page, locale, width)
    await inboxMenu(section).click()
    await page.getByRole('menuitem', { name: words.open, exact: true }).click()
    await expect(list.getByRole('heading', { name: words.title })).toBeFocused()
    await expect(list.getByRole('checkbox', { checked: true })).toHaveCount(26)
    await expect(list.locator('[data-section]')).toHaveCount(3)
    await expect(list.getByRole('heading', { level: 4 })).toHaveText([
      words.drop,
      words.later,
      words.take,
    ])
    // Newest first, as the questions stand.
    expect(await titlesIn(part(list, 'drop'))).toEqual(['Group 16', 'Group 5'])
    expect(await titlesIn(part(list, 'later'))).toEqual(['Group 22', 'Group 11'])
    await expect(part(list, 'drop').getByRole('listitem').first()).toContainText(words.dropRow)
    await expect(part(list, 'later').getByRole('listitem').first()).toContainText(words.laterRow)

    // The press that sends is on the screen at the list's top, and nothing runs out of it.
    const accept = list.getByRole('button', { name: words.accept(26), exact: true })
    await expect(accept).toBeInViewport({ ratio: 1 })
    const pane = present(await list.boundingBox(), 'list')
    expect(pane.x + pane.width).toBeLessThanOrEqual(width)
    expect(await list.evaluate((box) => box.scrollWidth - box.clientWidth)).toBeLessThanOrEqual(0)
    await page.screenshot({ path: testInfo.outputPath(`approve-${width}-${locale}.png`) })
    await list.getByRole('checkbox').nth(14).scrollIntoViewIfNeeded()
    await expect(accept).toBeInViewport({ ratio: 1 })
    expect(requests.writes).toHaveLength(0)

    await accept.click()
    const result = section.getByRole('status').filter({ hasText: words.sent(26) })
    await expect(result).toBeFocused()
    await expect(result).toBeInViewport()
    await expect(list).toHaveCount(0)
    expect(new Set(requests.writes.map(({ body }) => body.id)).size).toBe(26)
    expect(requests.writes).toHaveLength(26)
    await page.screenshot({ path: testInfo.outputPath(`approved-${width}-${locale}.png`) })
  })
}

for (const { width, locale } of [CASES[0], CASES[5]]) {
  const words = WORDS[locale]

  test(`at ${width}px in ${locale} the keyboard alone takes one row off and sends the rest`, async ({
    page,
  }) => {
    const { section, requests, list, entries } = await openGroups(page, locale, width)
    await inboxMenu(section).press('Enter')
    await page.getByRole('menuitem', { name: words.open, exact: true }).press('Enter')
    await expect(list.getByRole('heading', { name: words.title })).toBeFocused()
    const boxes = list.getByRole('checkbox')
    // Tab stops at the way to close the list, then once at its boxes.
    await page.keyboard.press('Tab')
    await page.keyboard.press('Tab')
    await expect(boxes.first()).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(boxes.nth(1)).toBeFocused()
    await page.keyboard.press('Space')
    await expect(boxes.nth(1)).not.toBeChecked()
    await page.keyboard.press('End')
    await expect(boxes.last()).toBeFocused()
    // The part that sticks covers no box that holds focus.
    const accept = list.getByRole('button', { name: words.accept(25), exact: true })
    const [box, foot] = await Promise.all([
      boxes.last().boundingBox(),
      list.locator('[data-stuck-edge="end"]').boundingBox(),
    ])
    expect(present(box, 'box').y + present(box, 'box').height).toBeLessThanOrEqual(
      present(foot, 'foot').y,
    )
    await page.keyboard.press('Tab')
    await expect(accept).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(section.getByRole('status').filter({ hasText: words.sent(25) })).toBeFocused()
    expect(requests.writes).toHaveLength(25)
    const off = present(entries[4], 'the group taken off').request
    expect(requests.writes.map(({ body }) => body.id)).not.toContain(off.request_id)
    expect(off.status).toBe('pending')
  })

  test(`at ${width}px in ${locale} one refused stays named with its reason and goes again alone`, async ({
    page,
  }, testInfo) => {
    const { section, requests, list, entries } = await openGroups(page, locale, width)
    const refused = present(entries[15], 'the refused group').request
    let refusals = 0
    await page.route('**/api/modules/planning/request/answer', async (route) => {
      const body = route.request().postDataJSON() as { id: string }
      if (body.id !== refused.request_id || refusals) return route.fallback()
      refusals += 1
      return route.fulfill({ status: 409, json: {} })
    })
    await inboxMenu(section).click()
    await page.getByRole('menuitem', { name: words.open, exact: true }).click()
    await list.getByRole('button', { name: words.accept(26), exact: true }).click()
    await expect(section.getByRole('status').filter({ hasText: words.part })).toBeFocused()
    expect(refusals).toBe(1)
    expect(requests.writes).toHaveLength(25)
    const left = list.getByRole('listitem')
    await expect(left).toHaveCount(1)
    await expect(left).toContainText('Group 16')
    await expect(left.locator('[data-row-why]')).toHaveText(words.conflict)
    await page.screenshot({ path: testInfo.outputPath(`refused-${width}-${locale}.png`) })
    await list.getByRole('button', { name: words.accept(1), exact: true }).click()
    await expect(list).toHaveCount(0)
    expect(requests.writes).toHaveLength(26)
    expect(requests.writes.at(-1)?.body).toMatchObject({
      id: refused.request_id,
      answers: { answer: 'drop' },
    })
    await expect(rowOf(section, 'Group 16')).toBeAttached()
  })
}
