/**
 * The row of answers of a question of a kind, in «Needs my answer». Every kind's answers stand
 * inside its record at the row's end, at the widths its layout changes at and in both languages,
 * wrapping inside the row where they are wider than its line, the menu beside the last answer, and
 * an answer of the menu asks in the same boxes. On a group an agent proposes to put off or to drop, the main button approves the
 * agent's own day or its drop, named with its day or its count, and what comes of it is said over
 * the answers; doing the work against that proposal takes one press as well, and a drop asks first
 * even approved. Where the first answer takes a goal on, the box that leaves its start to the
 * person's word stands on the buttons' line or over it, and marking it moves nothing.
 */
import { expect } from '@playwright/test'
import type { Locator } from '@playwright/test'

import { motionsEnded } from './frames.ts'
import { inboxTab, showList, showQuestion } from './inboxPage.ts'
import { everyKind, groupProposing, ofPurpose, openKinds } from './questionKindsPage.ts'
import { expectInside } from './requestRow.ts'
import { test } from './test.ts'

const WIDTHS = [1280, 620, 390] as const

/** A task an agent moves into a goal: four answers, the widest row a kind has and its menu. */
const movedIn = () =>
  ofPurpose('task', {
    prompt: 'The moved-in question',
    prompt_message: {
      key: 'task_moved_in',
      values: { reference: 'MAIN-12', goal: 'MAIN-3', title: 'Export it' },
    },
  })

const MENU = /^(?:Ещё ответы|More answers)$/u

/**
 * The record's answers inside its row, the last of them ending it and a menu beside an answer. The
 * boxes are read in one frame: a record reads the rest of its content once in view, and its growth
 * between two reads would look like an answer on another line.
 */
async function endsRow(record: Locator, what: string) {
  const row = record.locator('.request-actions')
  await expectInside(row, what)
  const { end, tops } = await row.evaluate((node) => {
    const boxes = [...node.querySelectorAll<HTMLElement>('.request-pair button')]
      .filter((button) => button.getClientRects().length > 0)
      .map((button) => button.getBoundingClientRect())
    const gap = node.getBoundingClientRect().right - (boxes.at(-1)?.right ?? Number.NaN)
    return { end: Math.abs(gap), tops: boxes.map(({ top }) => top) }
  })
  expect(tops.length, `${what}: the answers are drawn`).toBeGreaterThan(0)
  expect(end, what).toBeLessThanOrEqual(1)
  const menu = record.locator('.request-pair').getByRole('button', { name: MENU })
  if ((await menu.count()) === 0) return
  expect(tops.at(-2), `${what}: the menu on a line of its own`).toBe(tops.at(-1))
}

for (const locale of ['ru', 'en'] as const)
  for (const width of WIDTHS)
    test(`at ${width}px in ${locale} every kind's answers stand inside its record, at the row's end`, async ({
      page,
    }) => {
      await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
      const entries = [...everyKind(), movedIn()]
      const { section } = await openKinds(page, entries, width)
      const rows = section.locator('.request-row')
      // The result in review stands in a tab of its own.
      for (const [tab, count] of [
        ['accept', 1],
        ['answer', entries.length - 1],
      ] as const) {
        await showList(section)
        await inboxTab(section, tab).click()
        await expect(rows).toHaveCount(count)
        for (let at = 0; at < count; at += 1) {
          await showList(section)
          await rows.nth(at).click()
          await endsRow(
            section.locator('.request-card'),
            `${locale} ${width}px, ${tab}, record ${at + 1}`,
          )
        }
      }
      // The answer in the menu asks first, in the boxes beside it, and the row keeps them.
      const moved = await showQuestion(
        section,
        /(?:moving this task into|перенести эту задачу в) MAIN-3\b/u,
      )
      await moved.getByRole('button', { name: MENU }).click()
      await page.getByRole('menuitem', { name: /^(?:Отменить задачу…|Cancel the task…)$/u }).click()
      await expect(moved.getByRole('alert')).toBeVisible()
      await endsRow(moved, `${locale} ${width}px, asking`)
    })

const START = {
  en: {
    mark: 'Start only on my word',
    approve: 'Approve: do (3)',
    waits: /until you press “Start” on the goal’s card\.$/u,
  },
  ru: {
    mark: 'Начать только по моему слову',
    approve: 'Одобрить: делать (3)',
    waits: /пока вы не нажмёте «Начать» в карточке цели\.$/u,
  },
} as const

for (const locale of ['ru', 'en'] as const)
  for (const width of WIDTHS)
    test(`at ${width}px in ${locale} leaving the start to the person's word moves nothing and goes with the answer`, async ({
      page,
    }) => {
      await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
      const words = START[locale]
      const asked = ofPurpose('triage', { prompt: 'To start later' })
      const { requests, show } = await openKinds(page, [asked], width)
      const group = await show('To start later')
      const approve = group.getByRole('button', { name: words.approve, exact: true })
      const mark = group.getByRole('checkbox', { name: words.mark })
      await approve.scrollIntoViewIfNeeded()
      // The window slides into place as it opens and takes the question with it.
      await motionsEnded(group)
      const places = () => Promise.all([approve.boundingBox(), mark.boundingBox()])
      const before = await places()
      await group.getByText(words.mark, { exact: true }).click()
      await expect(mark).toBeChecked()
      await expect(group.locator('[data-request-effect]')).toHaveText(words.waits)
      expect(await places()).toEqual(before)
      await endsRow(group, `${locale} ${width}px, marked`)
      await approve.click()
      await expect
        .poll(() => requests.writes.map((write) => write.body.answers))
        .toEqual([{ answer: 'do', items: ['main-311', 'main-312', 'main-313'], start: 'word' }])
    })

/** A group the agent proposes to put off or to drop, in each language. */
const PROPOSED = {
  en: {
    later: 'Approve: put off until February 1, 2099',
    drop: 'Approve: don’t do (3)…',
    do: 'Do',
    otherDay: 'Another date…',
    dropNow: 'Don’t do (3)',
    waits: 'The goal waits with the ticked findings until February 1, 2099.',
  },
  ru: {
    later: 'Одобрить: отложить до 1 февраля 2099',
    drop: 'Одобрить: не делать (3)…',
    do: 'Делать',
    otherDay: 'Другой срок…',
    dropNow: 'Не делать (3)',
    waits: 'Цель с отмеченными находками будет ждать до 1 февраля 2099.',
  },
} as const

for (const locale of ['ru', 'en'] as const)
  for (const width of [1280, 390])
    test(`at ${width}px in ${locale} a group's main button approves the agent's day or its drop, and Do beside it goes in one press`, async ({
      page,
    }) => {
      await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
      const words = PROPOSED[locale]
      const items = ['main-311', 'main-312', 'main-313']
      const day = '2099-02-01'
      const entries = [
        groupProposing('later', { prompt: 'To put off' }, day),
        groupProposing('later', { prompt: 'To do instead' }, day),
        groupProposing('drop', { prompt: 'To drop' }),
      ]
      const { record, requests, show } = await openKinds(page, entries, width)
      const answer = (prompt: string, name: string) =>
        record(prompt).getByRole('button', { name, exact: true })

      // The day the agent named stands on the button and under it, and goes with one press: the
      // server takes the agent's own where the answer names none.
      const putOff = await show('To put off')
      await expect(putOff.locator('[data-request-effect]')).toHaveText(words.waits)
      await expect(answer('To put off', words.otherDay)).toBeVisible()
      await answer('To put off', words.later).click()
      // Against the proposal in one press too, with nothing more asked.
      await show('To do instead')
      await answer('To do instead', words.do).click()
      // What cancels the work asks first even where the agent proposed it.
      await show('To drop')
      await answer('To drop', words.drop).click()
      await expect(record('To drop').getByRole('alert')).toBeVisible()
      await answer('To drop', words.dropNow).click()
      await expect
        .poll(() => requests.writes.map((write) => write.body.answers))
        .toEqual([
          { answer: 'later', items },
          { answer: 'do', items },
          { answer: 'drop', items },
        ])
    })
