import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import type { ExecutorQuestion } from '@/shared/api/inputRequestApi.ts'
import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'
import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { firstAnswer } from '../support/inputRequests.ts'
import { installDiscussionBackend } from './discussionBackend.ts'
import { frames } from './frames.ts'
import { identity, now, spaceRef, spaceScope, workItemRef } from './planningFixtures.ts'
import { assign, checkQuestionActions, openQuestionCard } from './questionActions.ts'
import { question } from './questionBackend.ts'
import { test } from './test.ts'

const route = serializePlatformRoute({
  module_id: 'planning',
  scope: spaceScope,
  entity: planningWorkItemEntity(workItemRef),
})
const first = identity(80)
const successor = identity(81)
const prompt = 'What did the comparison show?'
const reply = 'The two reports contain the same totals.'
const answerNote = 'Only settled entries were compared.'

function delayedResponse<T>() {
  let release: ((value: T) => void) | undefined
  const promise = new Promise<T>((resolve) => {
    release = resolve
  })
  return { promise, release: (value: T) => release?.(value) }
}

async function setup(
  page: Page,
  delays: { firstResponse?: Promise<void>; retryResponse?: Promise<number> } = {},
) {
  const { item } = await installDiscussionBackend(page)
  assign(item, first)
  const attempts: ExecutorQuestion[] = []
  let historyRead = 0
  let entry: InputRequestEntry | undefined
  await page.route('**/api/modules/planning/request/to-executor**', async (intercepted) => {
    const request = intercepted.request()
    if (request.method() === 'GET') {
      historyRead += 1
      return intercepted.fulfill({ json: { items: entry ? [entry] : [], next_offset: null } })
    }
    const sent = request.postDataJSON() as ExecutorQuestion
    attempts.push(sent)
    if (sent.expected_revision !== item.revision)
      return intercepted.fulfill({
        status: 409,
        json: { error: { code: 'revision_conflict', message: 'Stale item' } },
      })
    if (!entry) {
      entry = question({
        request_id: sent.request_id,
        addressee: sent.session,
        prompt: sent.prompt,
        fields: [{ id: 'answer', label: 'Answer', type: 'text', required: true, options: [] }],
        status: 'pending',
      })
      // The write committed, then the response was lost on the way back.
      await delays.firstResponse
      return intercepted.abort('failed')
    }
    const status = (await delays.retryResponse) ?? 200
    if (status !== 200)
      return intercepted.fulfill({
        status,
        json: { error: { code: 'workflow_guard', message: 'Refused' } },
      })
    return intercepted.fulfill({
      json: { interface_version: 'valkama-planning-requests', ...entry },
    })
  })
  return {
    item,
    attempts,
    get historyRead() {
      return historyRead
    },
    answer() {
      if (!entry) throw new Error('Send the question before answering it')
      entry = {
        ...entry,
        request: {
          ...entry.request,
          ...firstAnswer,
          status: 'answered',
          revision: 1,
          answers: { answer: reply },
          note: answerNote,
          answered_by: 'executor',
          by_person: false,
          resolved_at: now,
        },
      }
    },
  }
}

const words = {
  en: {
    ask: 'Ask the executor',
    prompt: 'Question',
    send: 'Send question',
    history: 'Questions to executors',
    stale: 'The question could not be sent.',
    changed: 'The executor changed.',
    recipients: ['Draft recipient', 'Current executor'],
    unavailable: 'The executor is unavailable.',
    refresh: 'Refresh card',
    retarget: 'Use current executor',
    uncertain: 'Sending could not be confirmed.',
    retry: 'Retry send',
    waiting: 'Waiting for an answer',
    accepted: 'Question accepted',
    answered: 'Answered',
  },
  ru: {
    ask: 'Задать вопрос исполнителю',
    prompt: 'Вопрос',
    send: 'Отправить вопрос',
    history: 'Вопросы исполнителям',
    stale: 'Не удалось отправить вопрос.',
    changed: 'Исполнитель сменился.',
    recipients: ['Адресат черновика', 'Текущий исполнитель'],
    unavailable: 'Исполнитель недоступен.',
    refresh: 'Обновить карточку',
    retarget: 'Выбрать текущего исполнителя',
    uncertain: 'Не удалось подтвердить отправку.',
    retry: 'Повторить отправку',
    waiting: 'Ожидает ответа',
    accepted: 'Вопрос принят',
    answered: 'Отвечен',
  },
}

test('question history distinguishes loading and failure from an empty read', async ({ page }) => {
  await setup(page)
  const delayed = delayedResponse<void>()
  await page.route(
    '**/api/modules/planning/request/to-executor?*',
    async (request) => {
      await delayed.promise
      return request.fulfill({ status: 503, json: {} })
    },
    { times: 1 },
  )
  await page.goto(route)
  const panel = page.getByRole('region', { name: words.en.history })
  await expect(panel.getByRole('status')).toHaveText('Loading questions…')
  delayed.release(undefined)
  await expect(panel.getByRole('status')).toHaveText('Could not load questions.')
  await panel.getByRole('button', { name: 'Refresh answers' }).click()
  await expect(panel.getByRole('status')).toHaveCount(0)
  await expect(panel.getByRole('button', { name: words.en.history })).toHaveCount(0)
  const ask = panel.getByRole('button', { name: words.en.ask })
  await ask.press('Enter')
  await panel.getByRole('button', { name: 'Cancel' }).press('Enter')
  await expect(ask).toBeFocused()
})

for (const width of [1440, 1024, 390])
  test(`executor actions keep their fill and keyboard ring at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.addInitScript(() => localStorage.setItem('valkama-locale', 'ru'))
    const backend = await setup(page)
    await openQuestionCard(page, route, width)
    const panel = page.getByRole('region', { name: words.ru.history })
    await expect(panel.getByRole('button', { name: words.ru.history })).toHaveCount(0)
    await panel.getByRole('button', { name: words.ru.ask }).click()
    await panel.getByRole('textbox', { name: words.ru.prompt }).fill(prompt)
    await panel.getByRole('button', { name: words.ru.send }).click()
    await panel.getByRole('button', { name: words.ru.retry }).click()
    await expect(panel.getByText(prompt, { exact: true })).toBeVisible()
    expect(backend.attempts).toHaveLength(2)
    await checkQuestionActions(panel, words.ru)
  })

for (const viewport of [
  { width: 1280, height: 720 },
  { width: 390, height: 844 },
])
  for (const locale of ['en', 'ru'] as const) {
    const copy = words[locale]

    test(`ask the current executor at ${viewport.width}px in ${locale}`, async ({ page }) => {
      await page.setViewportSize(viewport)
      await page.addInitScript(
        (language) => localStorage.setItem('valkama-locale', language),
        locale,
      )
      const backend = await setup(page)
      await page.goto(route)
      const panel = page.getByRole('region', { name: copy.history })
      const fits = () => panel.evaluate((node) => node.scrollWidth <= node.clientWidth)
      await expect(
        page.locator('.discussion').getByRole('region', { name: copy.history }),
      ).toBeVisible()
      await panel.getByRole('button', { name: copy.ask }).click()
      const draft = panel.getByRole('textbox', { name: copy.prompt })
      await expect(draft).toBeFocused()
      await expect(panel.getByText(first, { exact: false })).toBeVisible()
      await draft.fill(prompt)
      await expect.poll(() => backend.historyRead).toBe(1)
      expect(backend.attempts).toHaveLength(0)

      assign(backend.item, successor)
      await panel.getByRole('button', { name: copy.send }).click()
      await expect(panel.getByRole('alert')).toContainText(copy.stale)
      await expect(draft).toHaveValue(prompt)
      await panel.getByRole('button', { name: copy.refresh }).click()
      await expect(panel.getByRole('button', { name: copy.send })).toBeDisabled()
      const change = panel.getByRole('alert')
      await expect(change).toContainText(copy.changed)
      await expect(change.getByRole('term')).toHaveText(copy.recipients)
      await expect(change.getByRole('definition')).toContainText([first, successor])
      await expect(draft).toHaveValue(prompt)
      expect(await fits()).toBe(true)
      await panel.getByRole('button', { name: copy.retarget }).click()
      expect(backend.attempts).toHaveLength(1)
      await expect(change).toHaveCount(0)
      await expect(draft).toBeFocused()
      await expect(draft).toHaveValue(prompt)
      await expect(panel.getByText(successor, { exact: false })).toBeVisible()
      await panel.getByRole('button', { name: copy.send }).click()
      await expect(panel.getByRole('alert')).toContainText(copy.uncertain)
      await panel.getByRole('button', { name: copy.retry }).click()
      await expect(panel.getByRole('status')).toHaveText(copy.accepted)
      await expect(panel.getByText(copy.waiting, { exact: false })).toBeVisible()
      await expect(panel.getByText(prompt, { exact: true })).toHaveCount(1)
      expect(backend.attempts).toHaveLength(3)
      expect(backend.attempts.map(({ session }) => session)).toEqual([first, successor, successor])
      expect(backend.attempts[1]).toEqual(backend.attempts[2])
      expect(backend.attempts[1]).toMatchObject({ ...spaceRef, prompt })

      backend.answer()
      await page.reload()
      await page.emulateMedia({ forcedColors: 'active' })
      const history = panel.getByRole('button', { name: copy.history })
      const inset = await history.evaluate((button) => getComputedStyle(button).paddingInlineEnd)
      expect(Number.parseFloat(inset)).toBeGreaterThan(0)
      await expect(history).toHaveCSS('padding-inline-start', inset)
      await history.click()
      await expect(panel.getByText(copy.answered, { exact: false })).toBeVisible()
      await expect(panel.getByText(reply, { exact: true })).toBeVisible()
      await expect(panel.getByText(answerNote, { exact: true })).toBeVisible()
      const exchange = panel.locator('dl').filter({ hasText: answerNote })
      await expect(exchange.getByRole('term')).toHaveText(
        locale === 'ru' ? ['Вопрос', 'Ответ', 'Примечание'] : ['Question', 'Answer', 'Note'],
      )
      expect(await fits()).toBe(true)
      expect(backend.attempts).toHaveLength(3)
    })
  }

test('leaving a card asks before losing an unsent executor question', async ({ page }) => {
  const backend = await setup(page)
  await page.goto(route)
  const panel = page.getByRole('region', { name: words.en.history })
  await panel.getByRole('button', { name: words.en.ask }).click()
  const draft = panel.getByRole('textbox', { name: words.en.prompt })
  await draft.fill(prompt)
  await page.keyboard.press('Escape')
  await expect(
    page.getByText('Unsaved changes will be lost: question to the executor.'),
  ).toBeVisible()
  await page.getByRole('button', { name: 'Keep editing' }).click()
  await expect(draft).toHaveValue(prompt)
  expect(backend.attempts).toHaveLength(0)
})

for (const status of [200, 409]) {
  test(`history confirmation keeps a new draft when the previous retry returns ${status}`, async ({
    page,
  }) => {
    const delayed = delayedResponse<number>()
    const backend = await setup(page, { retryResponse: delayed.promise })
    const copy = words.en
    await page.goto(route)
    const panel = page.getByRole('region', { name: copy.history })
    await panel.getByRole('button', { name: copy.ask }).click()
    const draft = panel.getByRole('textbox', { name: copy.prompt })
    await draft.fill(prompt)
    await panel.getByRole('button', { name: copy.send }).click()
    await expect(panel.getByRole('alert')).toContainText(copy.uncertain)

    await panel.getByRole('button', { name: copy.retry }).click()
    await expect.poll(() => backend.attempts.length).toBe(2)
    await panel.getByRole('button', { name: copy.history }).click()
    await expect(panel.getByRole('status')).toHaveText(copy.accepted)
    await panel.getByRole('button', { name: copy.ask }).click()
    const next = 'Compare the previous period too?'
    await draft.fill(next)

    const completed = page.waitForResponse(
      (response) =>
        response.url().endsWith('/to-executor') && response.request().method() === 'POST',
    )
    delayed.release(status)
    const response = await completed
    await response.finished()
    await frames(page.locator(':root'))
    await expect(draft).toHaveValue(next)
    await expect(panel.getByRole('button', { name: copy.send })).toBeEnabled()
    await expect(panel.getByRole('alert')).toHaveCount(0)
    expect(backend.attempts).toHaveLength(2)
  })
}

test('a quiet executor leaves the draft visible and blocks sending again', async ({ page }) => {
  const backend = await setup(page)
  let submissions = 0
  await page.route('**/api/modules/planning/request/to-executor', (intercepted) => {
    submissions += 1
    return intercepted.fulfill({
      status: 409,
      json: {
        error: {
          code: 'workflow_guard',
          message: '[executor_unavailable] the current executor cannot answer',
        },
      },
    })
  })
  const copy = words.en
  await page.goto(route)
  const panel = page.getByRole('region', { name: copy.history })
  await panel.getByRole('button', { name: copy.ask }).click()
  const draft = panel.getByRole('textbox', { name: copy.prompt })
  await draft.fill(prompt)
  const send = panel.getByRole('button', { name: copy.send })
  await send.click()
  await expect(panel.getByRole('alert')).toContainText(copy.unavailable)
  await expect(draft).toHaveValue(prompt)
  await expect(send).toBeDisabled()
  expect(submissions).toBe(1)

  assign(backend.item, first, '2026-10-24T10:00:01Z')
  await panel.getByRole('button', { name: copy.refresh }).click()
  await expect(send).toBeEnabled()
  await expect(draft).toHaveValue(prompt)
  expect(submissions).toBe(1)
})

for (const order of [
  ['history', 'drop'],
  ['drop', 'history'],
] as const) {
  test(`reconciling the first write with ${order[0]} before ${order[1]} leaves one accepted question`, async ({
    page,
  }) => {
    const delayed = delayedResponse<void>()
    const backend = await setup(page, { firstResponse: delayed.promise })
    const copy = words.en
    await page.goto(route)
    const panel = page.getByRole('region', { name: copy.history })
    await panel.getByRole('button', { name: copy.ask }).click()
    const draft = panel.getByRole('textbox', { name: copy.prompt })
    await draft.fill(prompt)
    await panel.getByRole('button', { name: copy.send }).click()
    await expect.poll(() => backend.attempts.length).toBe(1)

    const actions = {
      history: async () => {
        await panel.getByRole('button', { name: copy.history }).click()
        await expect(panel.getByRole('status')).toHaveText(copy.accepted)
      },
      drop: async () => {
        const failed = page.waitForEvent('requestfailed', {
          predicate: (request) =>
            request.url().endsWith('/to-executor') && request.method() === 'POST',
        })
        delayed.release(undefined)
        await failed
        await frames(page.locator(':root'))
      },
    }
    for (const step of order) await actions[step]()

    await expect(panel.getByRole('alert')).toHaveCount(0)
    await expect(draft).toHaveCount(0)
    await expect(panel.getByText(prompt, { exact: true })).toHaveCount(1)
    expect(backend.attempts).toHaveLength(1)
  })
}

test('a credential failure on retry preserves the id of the unconfirmed question', async ({
  page,
}) => {
  const backend = await setup(page)
  const denied: ExecutorQuestion[] = []
  await page.route('**/api/modules/planning/request/to-executor', (intercepted) => {
    if (backend.attempts.length === 0 || denied.length === 2) return intercepted.fallback()
    denied.push(intercepted.request().postDataJSON() as ExecutorQuestion)
    return intercepted.fulfill({
      status: 401,
      json: { error: { code: 'invalid_session', message: 'Session credential refused' } },
    })
  })
  const copy = words.en
  await page.goto(route)
  const panel = page.getByRole('region', { name: copy.history })
  await panel.getByRole('button', { name: copy.ask }).click()
  await panel.getByRole('textbox', { name: copy.prompt }).fill(prompt)
  await panel.getByRole('button', { name: copy.send }).click()
  await expect(panel.getByRole('alert')).toContainText(copy.uncertain)
  const retry = panel.getByRole('button', { name: copy.retry })
  await retry.click()
  await expect(panel.getByRole('alert')).toContainText(copy.uncertain)
  await expect(retry).toBeEnabled()
  const firstSend = backend.attempts[0]
  expect(denied).toEqual([firstSend, firstSend])
  await retry.click()
  await expect(panel.getByRole('status')).toHaveText(copy.accepted)
  await expect(panel.getByText(prompt, { exact: true })).toHaveCount(1)
  expect(backend.attempts).toEqual([firstSend, firstSend])
})
