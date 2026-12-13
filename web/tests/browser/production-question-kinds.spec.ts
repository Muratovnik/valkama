/**
 * The kinds of question in «Needs my answer», at the widths its layout changes at: each purpose
 * the owner answers is drawn as its kind, with the content and the answers of the kinds table, and
 * one press writes the option it names; «Later…» puts a question off to a day, to new comments,
 * to whichever of the two comes first, said by a line right under the day and the count, or
 * to a card's close, and a value becoming one it takes moves nothing; a question its card's close took
 * away says so; and the tabs over the list show one kind's questions, drop a kind with none, give
 * way to «All» when the open kind empties, and are what «Question N of M» counts. A task in a goal shows its goal and the goal's conditions, the goal
 * read by the reference the task's card names it by, at a phone's width in both languages too.
 * Every kind's answers stand inside its record at the row's end, in both languages, wrapping
 * inside the row where they are wider than its line.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { spaceScope, workItem, workItemRef } from './planningFixtures.ts'
import { WORDS } from './questionGroupsPage.ts'
import { everyKind, ofPurpose, openKinds } from './questionKindsPage.ts'
import { expectInside } from './requestRow.ts'
import { held } from './served/preview.ts'
import { briefAnswer, itemAnswer } from './servedAnswers.ts'
import { test } from './test.ts'
import { eitherUnderTheCount, placesIn, stayedPut, untilFields } from './untilChoice.ts'

const WIDTHS = [1280, 620, 390] as const
const POLL = 30_000

/**
 * What each kind's buttons say, in order, and a line of its content: the kinds table. A return
 * says all it needs in its own words, so its content is empty.
 */
const KINDS = [
  { prompt: 'The review question', answers: ['Accept', 'Return to work'], shows: 'Task outcome' },
  { prompt: 'The triage question', answers: ['Do', 'Later…', 'Don’t do'], shows: 'MAIN-311' },
  {
    prompt: 'The goal question',
    answers: ['Do', 'Later…', 'Don’t do'],
    shows: 'Open work under it: 0',
  },
  {
    prompt: 'The task question',
    answers: ['Do', 'Later…', 'Move out of the goal', 'Don’t do'],
    shows: 'Deliver the exact project vertical slice.',
  },
  {
    prompt: 'The condition question',
    answers: ['Allow', 'Keep'],
    shows: 'Checked on two channels',
  },
  { prompt: 'The cancel question', answers: ['Cancel', 'Keep'], shows: 'MAIN-301' },
  {
    prompt: 'The confirm question',
    answers: ['I confirm', 'Leave it open'],
    shows: 'The adapter delivers to the tray.',
  },
  { prompt: 'The return question', answers: ['Do', 'Later…', 'Don’t do'], shows: '' },
]

for (const width of WIDTHS) {
  test(`at ${width}px each kind shows its content and answers, and one press writes its option`, async ({
    page,
  }) => {
    const { dialog, record, requests } = await openKinds(page, everyKind(), width)
    // The choice of options keeps its form.
    const choice = record('Where should the comments go?')
    await expect(choice.getByRole('radio')).toHaveCount(3)
    await expect(choice.getByRole('button', { name: 'Send', exact: true })).toBeVisible()
    for (const kind of KINDS) {
      const one = record(kind.prompt)
      // What a kind reads from its card is read once its record comes into view.
      await one.scrollIntoViewIfNeeded()
      await expect(one.getByRole('radio')).toHaveCount(0)
      await expect(one.locator('.request-pair').getByRole('button')).toHaveText(kind.answers)
      await expect(one.locator('[data-kind-subject]')).toContainText(kind.shows)
    }
    await expect(record('The return question').locator('[data-kind-subject]')).toHaveText('')
    // A condition says what each rewritten step was and becomes, and why.
    const condition = record('The condition question').locator('[data-kind-subject]')
    await expect(condition.locator('[data-kind-part="removed"]')).toContainText('Sound is checked')
    await expect(condition.locator('[data-kind-part="rewritten"]')).toContainText(
      'Checked on three channels',
    )
    await expect(condition.locator('[data-kind-part="why"]')).toContainText('third channel')
    // A cancel names who holds what closes, and what the sessions at work answered.
    const subject = record('The cancel question').locator('[data-kind-subject]')
    await expect(subject.locator('[data-kind-part="closes"]')).toContainText('codex · 71aa0000')
    await expect(subject.locator('[data-kind-part="consent"]')).toContainText(
      'objects: Two thirds are done.',
    )

    await record('The review question').getByRole('button', { name: 'Accept', exact: true }).click()
    await expect
      .poll(() => requests.writes.map((write) => write.body.answers))
      .toEqual([{ answer: 'accept' }])
    await expect(record('The review question').locator('.request-state')).toContainText(
      'You answered',
    )
    // Cancel asks first: its first press writes nothing.
    const cancel = record('The cancel question')
    await cancel.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(cancel.getByRole('alert')).toHaveText('«Cancel» — are you sure?')
    expect(requests.writes).toHaveLength(1)
    await expect(dialog.getByRole('tablist', { name: 'Kinds of question' })).toBeVisible()
  })

  test(`at ${width}px «Later…» puts a question off to a day, comments or both, or a card`, async ({
    page,
  }) => {
    const byDay = ofPurpose('return', { prompt: 'Put off by a day' })
    const byCard = ofPurpose('goal', { prompt: 'Put off by a card' })
    const byBoth = ofPurpose('return', { prompt: 'Put off by comments' })
    const { record, requests } = await openKinds(page, [byDay, byCard, byBoth], width)

    const day = record('Put off by a day')
    await day.getByRole('button', { name: 'Later…', exact: true }).click()
    const putOff = day.getByRole('button', { name: 'Put off', exact: true })
    await expect(putOff).toBeDisabled()
    await expect(putOff).toHaveAccessibleDescription(
      'Choose a day, a number of new comments, or a card whose closing brings it back.',
    )
    await day.getByLabel('Until a day').fill('2099-03-01')
    await putOff.click()

    const card = record('Put off by a card')
    await card.getByRole('button', { name: 'Later…', exact: true }).click()
    const combo = card.getByRole('combobox', { name: 'Until a card closes' })
    await combo.click()
    await combo.pressSequentially('tray')
    // Only the open card of the question's space is offered; a closed one is not.
    const options = page.getByRole('option')
    await expect(options).toHaveText(['MAIN-320 Tray delivery adapter'])
    await options.first().click()
    await expect(combo).toHaveValue('MAIN-320 Tray delivery adapter')
    await card.getByRole('button', { name: 'Put off', exact: true }).click()

    const both = record('Put off by comments')
    await both.getByRole('button', { name: 'Later…', exact: true }).click()
    await both.getByLabel('New comments').fill('3')
    await expect(both.locator('[data-until="either"]')).toHaveCount(0)
    await both.getByLabel('Until a day').fill('2099-03-01')
    const either = both.locator('[data-until="either"]')
    await expect(either).toHaveText(
      'It comes back on the day or the comments, whichever comes first.',
    )
    const box = await either.boundingBox()
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    )
    await both.getByRole('button', { name: 'Put off', exact: true }).click()

    await expect
      .poll(() => requests.writes.map((write) => write.body.answers))
      .toEqual([
        { answer: 'later', until: '2099-03-01' },
        { answer: 'later', until: 'MAIN-320' },
        { answer: 'later', until: '2099-03-01 or 3 comments' },
      ])
  })

  test(`at ${width}px a long review outcome keeps the question and its decision in view`, async ({
    page,
  }) => {
    const prompt = 'Can the export be accepted?'
    const last = 'The final check confirmed recovery from a failed export.'
    const done = [
      ...Array.from(
        { length: 16 },
        (_, index) => `Check ${index + 1} compared the exported fields with the selected source.`,
      ),
      last,
    ].join('\n\n')
    const choice = ofPurpose(null)
    const { dialog, record, requests } = await openKinds(
      page,
      [choice, ofPurpose('review', { prompt, prompt_message: null })],
      width,
      {
        prepare: () =>
          page.route('**/api/modules/planning/work-item?*', (route) => {
            const query = new URL(route.request().url()).searchParams
            if (query.get('reference') !== workItemRef.reference || query.get('brief') === 'true')
              return route.fallback()
            return route.fulfill({
              json: itemAnswer(spaceScope, workItemRef, {
                ...workItem,
                summary: { done, next: '' },
              }),
            })
          }),
      },
    )
    const queue = dialog.locator('[data-request-waiting]')
    await expect(queue).toHaveCount(2)
    await expect(queue.first().getByText(prompt, { exact: true })).toBeVisible()

    const review = record(prompt)
    const outcome = review.getByRole('button', { name: 'Task outcome', exact: true })
    await expect(outcome).toHaveAttribute('aria-expanded', 'false')
    await expect(review.getByText(prompt, { exact: true })).toBeInViewport()
    await expect(review.getByRole('button', { name: 'Accept', exact: true })).toBeInViewport()
    await expect(review.getByText(last, { exact: true })).toBeHidden()

    await outcome.click()
    await expect(review.getByText(last, { exact: true })).toBeVisible()
    expect(requests.writes).toHaveLength(0)
  })

  test(`at ${width}px a question its card's close withdrew says why, with what was left unsent`, async ({
    page,
  }) => {
    const withdrawn = ofPurpose('goal', { prompt: 'Withdrawn by a close' })
    const { record, requests } = await openKinds(page, [withdrawn, ofPurpose('review')], width)
    const one = record('Withdrawn by a close')
    await one.getByRole('button', { name: 'Later…', exact: true }).click()
    await one.getByLabel('Until a day').fill('2099-03-01')

    requests.settle(withdrawn.request.request_id, {
      status: 'expired',
      expired_reason: 'item_cancelled',
      resolved_at: '2026-10-24T11:00:00Z',
    })
    await page.clock.runFor(POLL)

    await expect(one.locator('.request-state')).toContainText(
      'Question withdrawn: MAIN-264 was closed',
    )
    await expect(one.locator('.request-unsent-text')).toContainText('2099-03-01')
    expect(requests.writes).toHaveLength(0)
  })

  test(`at ${width}px the tabs show one kind, count it, and give way to All when it empties`, async ({
    page,
  }) => {
    const reviews = [
      ofPurpose('review', { prompt: 'First review' }),
      ofPurpose('review', { prompt: 'Second review' }),
    ]
    const entries = [ofPurpose(null), ...reviews, ofPurpose('goal', { prompt: 'A goal' })]
    const { dialog, record, requests } = await openKinds(page, entries, width)
    const tabs = dialog.getByRole('tablist', { name: 'Kinds of question' }).getByRole('tab')
    // A tab per kind the list holds, with how many of it wait; none for a kind it does not hold.
    await expect(tabs).toHaveText(['All', 'Choice 1', 'Review 2', 'Goals 1'])
    const place = dialog.locator('.request-navigator-now')
    await expect(place).toHaveText('Question 1 of 4')

    await tabs.filter({ hasText: 'Review' }).click()
    await expect(tabs.filter({ hasText: 'Review' })).toHaveAttribute('aria-selected', 'true')
    const panel = dialog.getByRole('tabpanel', { name: 'Review 2' })
    await expect(panel.locator('.request-card')).toHaveCount(2)
    await expect(record('A goal')).toHaveCount(0)
    await expect(place).toHaveText('Question 1 of 2')

    // Both reviews are answered in another window, and nobody here touched them: the kind empties.
    for (const review of reviews)
      requests.settle(review.request.request_id, {
        status: 'answered',
        answers: { answer: 'accept' },
        answered_by: 'user',
        by_person: true,
        resolved_at: '2026-10-24T11:00:00Z',
      })
    await page.clock.runFor(POLL)
    await expect(record('First review')).toHaveCount(0)
    await expect(tabs).toHaveText(['All', 'Choice 1', 'Goals 1'])
    await expect(tabs.filter({ hasText: 'All' })).toHaveAttribute('aria-selected', 'true')
    await expect(record('A goal')).toHaveCount(1)
    await expect(place).toHaveText('Question 1 of 2')
  })
}

for (const locale of ['ru', 'en'] as const)
  for (const width of WIDTHS)
    test(`at ${width}px in ${locale} a valid value in «Later…» moves nothing, and «whichever comes first» stands under the day and the count`, async ({
      page,
    }) => {
      await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
      const words = WORDS[locale]
      const { record, requests } = await openKinds(
        page,
        [ofPurpose('return', { prompt: 'Put off by both' })],
        width,
      )
      const both = record('Put off by both')
      const later = both.getByRole('button', { name: words.later, exact: true })
      await later.click()
      const day = both.getByLabel(words.day)
      const count = both.getByLabel(words.count)
      const either = both.locator('[data-until="either"]')
      const putOff = both.getByRole('button', { name: words.putOff, exact: true })
      // The fields, «Put off» and the answers under them.
      const places = () => placesIn(both, both, words, [putOff, later])

      // A count the server does not take keeps «Put off» unavailable with its reason, and
      // one it takes makes it available: the reason goes and nothing moves, the card's field
      // beside the day and the count from 620px either way.
      await count.fill('1000')
      await expect(putOff).toBeDisabled()
      const refused = await places()
      const before = await untilFields(both, words)
      expect(before.card.top < before.count.bottom).toBe(width >= 620)
      await count.fill('3')
      await expect(putOff).toBeEnabled()
      stayedPut(await places(), refused)

      // So with a day too: the line appears, taking its own room and no other, and stays as the
      // count becomes one the server takes, which moves nothing.
      await count.fill('1000')
      await expect(putOff).toBeDisabled()
      await day.fill('2099-03-01')
      await eitherUnderTheCount(both, words, before)
      const lined = await places()
      await count.fill('3')
      await expect(putOff).toBeEnabled()
      await expect(either).toBeVisible()
      stayedPut(await places(), lined)

      await putOff.click()
      await expect
        .poll(() => requests.writes.map((write) => write.body.answers))
        .toEqual([{ answer: 'later', until: '2099-03-01 or 3 comments' }])
    })

/** A task an agent moves into a goal: its four answers are the widest row a kind has. */
const movedIn = () =>
  ofPurpose('task', {
    prompt: 'The moved-in question',
    prompt_message: {
      key: 'task_moved_in',
      values: { reference: 'MAIN-12', goal: 'MAIN-3', title: 'Export it' },
    },
  })

/** The record's answers inside its row, the last of them ending it. */
async function endsRow(record: Locator, what: string) {
  const row = record.locator('.request-actions')
  await expectInside(row, what)
  const [rowBox, last] = await Promise.all([
    row.boundingBox(),
    record.locator('.request-pair').getByRole('button').last().boundingBox(),
  ])
  if (!rowBox || !last) throw new Error(`${what}: the row or its last answer is not drawn`)
  expect(Math.abs(last.x + last.width - (rowBox.x + rowBox.width)), what).toBeLessThanOrEqual(1)
}

for (const locale of ['ru', 'en'] as const)
  for (const width of WIDTHS)
    test(`at ${width}px in ${locale} every kind's answers stand inside its record, at the row's end`, async ({
      page,
    }) => {
      await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
      const entries = [...everyKind(), movedIn()]
      const { dialog } = await openKinds(page, entries, width)
      const records = dialog.locator('.request-card')
      await expect(records).toHaveCount(entries.length)
      for (let at = 0; at < entries.length; at += 1) {
        const record = records.nth(at)
        await record.scrollIntoViewIfNeeded()
        await endsRow(record, `${locale} ${width}px, record ${at + 1}`)
      }
      // The last answer asks first, and the row keeps its boxes while it asks.
      const moved = records.filter({
        has: page
          .locator('.request-prompt')
          .getByText(/(?:moves this task into|переносит эту задачу в) MAIN-3\b/u),
      })
      await moved.getByRole('button', { name: /^(?:Не делать|Don’t do)$/u }).click()
      await expect(moved.getByRole('alert')).toBeVisible()
      await endsRow(moved, `${locale} ${width}px, asking`)
    })

test('a list of one kind offers no kind tabs: All would be that kind again', async ({ page }) => {
  const { dialog, record } = await openKinds(page, [ofPurpose(null), ofPurpose(null)], 1280)
  await expect(record('Where should the comments go?')).toHaveCount(2)
  await expect(dialog.getByRole('tablist', { name: 'Inbox sections' })).toBeVisible()
  await expect(dialog.getByRole('tablist', { name: 'Kinds of question' })).toHaveCount(0)
})

/** The goal the task of the questions stands in, as its brief read answers it. */
const GOAL = held(330, 'Every switch says its state', {
  kind: 'goal',
  checklist: ['The switch names its state', 'The state is read aloud'].map((text, index) => ({
    id: `33333333-3333-4333-8333-00000000000${index}`,
    text,
    done: false,
    claimed_by: '',
    done_by: '',
    by_previous_holder: false,
  })),
})

/** The task's card names its goal, and the goal's brief read answers it. */
function serveGoal(page: Page) {
  return page.route('**/api/modules/planning/work-item?*', (route) => {
    const query = new URL(route.request().url()).searchParams
    const brief = query.get('brief') === 'true'
    const reference = query.get('reference')
    if (reference === workItemRef.reference && !brief)
      return route.fulfill({
        json: itemAnswer(spaceScope, workItemRef, { ...workItem, parent: GOAL.reference }),
      })
    if (reference === GOAL.reference && brief) return route.fulfill(briefAnswer(GOAL))
    return route.fallback()
  })
}

const GOAL_WORDS = {
  en: {
    inGoal: 'Its goal',
    conditions: 'Conditions of the goal',
    answers: ['Do', 'Later…', 'Move out of the goal', 'Don’t do'],
  },
  ru: {
    inGoal: 'Её цель',
    conditions: 'Условия цели',
    answers: ['Делать', 'Позже…', 'Вынести из цели', 'Не делать'],
  },
} as const

for (const { width, locale } of [
  { width: 1280, locale: 'en' },
  { width: 620, locale: 'en' },
  { width: 390, locale: 'en' },
  { width: 390, locale: 'ru' },
] as const) {
  test(`at ${width}px in ${locale} a task in a goal shows its goal and the goal’s conditions`, async ({
    page,
  }) => {
    const words = GOAL_WORDS[locale]
    await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
    const task = ofPurpose('task', { prompt: 'The task in its goal' })
    const { record } = await openKinds(page, [task], width, {
      prepare: () => serveGoal(page),
    })
    const one = record('The task in its goal')
    await one.scrollIntoViewIfNeeded()
    const subject = one.locator('[data-kind-subject="task"]')
    const goal = subject.locator('[data-kind-part="goal"]')
    await expect(goal).toContainText(words.inGoal)
    await expect(goal.getByRole('listitem')).toHaveText([`MAIN-330 ${GOAL.title}`])
    const conditions = subject.locator('[data-kind-part="conditions"]')
    await expect(conditions).toContainText(words.conditions)
    await expect(conditions.getByRole('listitem')).toHaveText([
      'The switch names its state',
      'The state is read aloud',
    ])
    await expect(subject.locator('[data-kind-part="description"]')).toContainText(
      'Deliver the exact project vertical slice.',
    )
    await expect(one.locator('.request-pair').getByRole('button')).toHaveText(words.answers)
    // A list with no marks starts where its label does, on the column's edge: indented, the
    // conditions stood 20px in from their label, a third edge beside the findings' boxes.
    const edges = await subject.evaluate((element) =>
      [...element.querySelectorAll('[data-kind-part]')].flatMap((part) => {
        const label = part.querySelector('.kind-label')?.getBoundingClientRect().left
        return [...part.querySelectorAll('li')].map((item) => {
          const words = document.createRange()
          words.selectNodeContents(item)
          return Math.round((words.getBoundingClientRect().left - (label ?? Number.NaN)) * 10) / 10
        })
      }),
    )
    expect(edges).toHaveLength(3)
    for (const edge of edges) expect(Math.abs(edge), JSON.stringify(edges)).toBeLessThanOrEqual(0.5)
    // Nothing of it runs past the record's edge.
    const overflow = await subject.evaluate((element) => element.scrollWidth - element.clientWidth)
    expect(overflow).toBeLessThanOrEqual(0)
  })
}
