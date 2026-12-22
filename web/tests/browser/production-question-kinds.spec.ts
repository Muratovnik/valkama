/**
 * The kinds of question in «Needs my answer», at the widths its layout changes at: each purpose
 * the owner answers is drawn as its kind, with the content and the answers of the kinds table, and
 * one press writes the option it names, what the agent proposes standing first as the main button;
 * «Put off…» puts a question off to a day, to new comments,
 * to whichever of the two comes first, said by a line right under the day and the count, or
 * to a card's close, and a value becoming one it takes moves nothing; a question its card's close took
 * away says so; and the tabs over the list show one kind's questions, drop a kind with none, give
 * way to «All» when the open kind empties, and are what «Question N of M» counts. A task in a goal shows its goal and the goal's conditions, the goal
 * read by the reference the task's card names it by, at a phone's width in both languages too.
 * How the row of answers itself stands is in production-question-answer-row.spec.ts.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { chooseInMenu, inboxTab, offeredInMenu } from './inboxPage.ts'
import { spaceScope, workItem, workItemRef } from './planningFixtures.ts'
import { WORDS } from './questionGroupsPage.ts'
import { everyKind, ofPurpose, openKinds } from './questionKindsPage.ts'
import { held } from './served/preview.ts'
import { briefAnswer, itemAnswer } from './servedAnswers.ts'
import { test } from './test.ts'
import { eitherUnderTheCount, placesIn, stayedPut, untilFields } from './untilChoice.ts'

const WIDTHS = [1280, 620, 390] as const
const POLL = 30_000

/**
 * What each kind's buttons say, in order, and a line of its content: the kinds table. The menu a
 * fourth answer stands in has no words of its own (''). A return says all it needs in its own
 * words, so its content is empty.
 */
const KINDS = [
  {
    prompt: 'The review question',
    answers: ['Accept the result', 'Return to work…'],
    shows: 'The task has no outcome written.',
  },
  {
    prompt: 'The triage question',
    answers: ['Approve: do (3)', 'Put off…', 'Don’t do…'],
    shows: 'MAIN-311',
  },
  {
    prompt: 'The goal question',
    answers: ['Approve: do', 'Put off…', 'Don’t do…'],
    shows: 'Open work under it: 0',
  },
  {
    prompt: 'The task question',
    answers: ['Approve: do', 'Put off…', 'Keep out of the goal', ''],
    shows: 'Deliver the exact project vertical slice.',
  },
  {
    prompt: 'The condition question',
    answers: ['Approve the change', 'Don’t change the conditions'],
    shows: 'Checked on two channels',
  },
  {
    prompt: 'The cancel question',
    answers: ['Approve: cancel (2)…', 'Don’t cancel'],
    shows: 'MAIN-301',
  },
  {
    prompt: 'The confirm question',
    answers: ['Approve: close', 'Leave open'],
    shows: 'The adapter delivers to the tray.',
  },
  {
    prompt: 'The return question',
    answers: ['Take it on', 'Put off again…', 'Don’t do…'],
    shows: '',
  },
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
      await inboxTab(dialog, kind.prompt === 'The review question' ? 'accept' : 'answer').click()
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

    await inboxTab(dialog, 'accept').click()
    await record('The review question')
      .getByRole('button', { name: 'Accept the result', exact: true })
      .click()
    await expect
      .poll(() => requests.writes.map((write) => write.body.answers))
      .toEqual([{ answer: 'accept' }])
    await expect(record('The review question').locator('.request-state')).toContainText(
      'You answered',
    )
    // Cancel asks first: its first press writes nothing. The pointer goes to it as a hand does: its
    // button comes to stand where the last press was, and a press there with no move is dropped.
    const cancel = record('The cancel question')
    await inboxTab(dialog, 'answer').click()
    await page.mouse.move(0, 0)
    await cancel.getByRole('button', { name: 'Approve: cancel (2)…', exact: true }).click()
    await expect(cancel.getByRole('alert')).toHaveText(
      'Confirm “Cancel (2)”: this work and the work listed above are cancelled.',
    )
    expect(requests.writes).toHaveLength(1)
  })

  test(`at ${width}px «Put off…» puts a question off to a day, comments or both, or a card`, async ({
    page,
  }) => {
    const byDay = ofPurpose('return', { prompt: 'Put off by a day' })
    const byCard = ofPurpose('goal', { prompt: 'Put off by a card' })
    const byBoth = ofPurpose('return', { prompt: 'Put off by comments' })
    const { record, requests } = await openKinds(page, [byDay, byCard, byBoth], width)

    const day = record('Put off by a day')
    await day.getByRole('button', { name: 'Put off again…', exact: true }).click()
    const putOff = day.getByRole('button', { name: 'Put off', exact: true })
    await expect(putOff).toBeDisabled()
    await expect(putOff).toHaveAccessibleDescription(
      'Choose a day, a number of new comments, or a card whose closing brings it back.',
    )
    await day.getByLabel('Until a day').fill('2099-03-01')
    await putOff.click()

    const card = record('Put off by a card')
    await card.getByRole('button', { name: 'Put off…', exact: true }).click()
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
    await both.getByRole('button', { name: 'Put off again…', exact: true }).click()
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
    await inboxTab(dialog, 'accept').click()
    await expect(queue).toHaveCount(1)
    await expect(queue.first().getByText(prompt, { exact: true })).toBeVisible()

    const review = record(prompt)
    const outcome = review.getByRole('button', { name: 'Task outcome', exact: true })
    await expect(outcome).toHaveAttribute('aria-expanded', 'false')
    await expect(review.getByText(prompt, { exact: true })).toBeInViewport()
    await expect(
      review.getByRole('button', { name: 'Accept the result', exact: true }),
    ).toBeInViewport()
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
    await one.getByRole('button', { name: 'Put off…', exact: true }).click()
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

  test(`at ${width}px the menu shows one kind, counts it, and gives way to All when it empties`, async ({
    page,
  }) => {
    const tasks = [
      ofPurpose('task', { prompt: 'First task' }),
      ofPurpose('task', { prompt: 'Second task' }),
    ]
    const entries = [
      ofPurpose(null),
      ...tasks,
      ofPurpose('goal', { prompt: 'A goal' }),
      ofPurpose('review'),
    ]
    const { dialog, record, requests } = await openKinds(page, entries, width)
    // An entry per kind the tab holds, with how many of it wait; none for a kind it does not.
    expect(await offeredInMenu(dialog, 'kind')).toEqual([
      'All',
      'Choice 1',
      'Goals 1',
      'Tasks in goals 2',
    ])
    const place = dialog.locator('.request-navigator-now')
    await expect(place).toHaveText('Question 1 of 4')

    await chooseInMenu(dialog, 'kind', 'Tasks in goals')
    const chip = dialog.locator('[data-part="kind"]')
    await expect(chip).toHaveText('Tasks in goals 2')
    await expect(dialog.locator('.request-card')).toHaveCount(2)
    await expect(record('A goal')).toHaveCount(0)
    await expect(place).toHaveText('Question 1 of 2')

    // Both are answered in another window, and nobody here touched them: the kind empties.
    for (const task of tasks)
      requests.settle(task.request.request_id, {
        status: 'answered',
        answers: { answer: 'do' },
        answered_by: 'user',
        by_person: true,
        resolved_at: '2026-10-24T11:00:00Z',
      })
    await page.clock.runFor(POLL)
    await expect(record('First task')).toHaveCount(0)
    await expect(chip).toHaveCount(0)
    expect(await offeredInMenu(dialog, 'kind')).toEqual(['All', 'Choice 1', 'Goals 1'])
    await expect(record('A goal')).toHaveCount(1)
    await expect(place).toHaveText('Question 1 of 2')
  })
}

for (const locale of ['ru', 'en'] as const)
  for (const width of WIDTHS)
    test(`at ${width}px in ${locale} a valid value in «Put off again…» moves nothing, and «whichever comes first» stands under the day and the count`, async ({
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
      const later = both.getByRole('button', { name: words.again, exact: true })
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

test('a list of one kind offers no kinds: All would be that kind again', async ({ page }) => {
  const { dialog, record } = await openKinds(page, [ofPurpose(null), ofPurpose(null)], 1280)
  await expect(record('Where should the comments go?')).toHaveCount(2)
  expect(await offeredInMenu(dialog, 'view')).toHaveLength(2)
  expect(await offeredInMenu(dialog, 'kind')).toEqual([])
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
    answers: ['Approve: do', 'Put off…', 'Keep out of the goal', ''],
  },
  ru: {
    inGoal: 'Её цель',
    conditions: 'Условия цели',
    answers: ['Одобрить: делать', 'Отложить…', 'Не оставлять в цели', ''],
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
