import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import type { ExecutorQuestion } from '@/shared/api/inputRequestApi.ts'
import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { firstAnswer } from '../support/inputRequests.ts'
import { installDiscussionBackend } from './discussionBackend.ts'
import { identity, now, spaceRef, spaceScope, workItemRef } from './planningFixtures.ts'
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

function assign(item: WorkItem, session: string) {
  const holder = `codex (session ${session})`
  item.revision += 1
  item.claim_ref = holder
  item.claim_state = 'live'
  item.claim = {
    holder,
    session_id: session,
    agent_id: null,
    state: 'live',
    source: 'codex-meta',
    acquired_at: now,
    last_seen: now,
    expires_at: null,
    executor: {
      session,
      agent: null,
      opened_in: '',
      opened_host: '',
      family: 'codex',
      state: 'live',
    },
  }
}

async function setup(page: Page) {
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
      return intercepted.abort('failed')
    }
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
    refresh: 'Обновить карточку',
    retarget: 'Выбрать текущего исполнителя',
    uncertain: 'Не удалось подтвердить отправку.',
    retry: 'Повторить отправку',
    waiting: 'Ожидает ответа',
    accepted: 'Вопрос принят',
    answered: 'Отвечен',
  },
}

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
      await panel.getByRole('button', { name: copy.ask }).click()
      const draft = panel.getByRole('textbox', { name: copy.prompt })
      await expect(draft).toBeFocused()
      await draft.fill(prompt)
      expect(backend.historyRead).toBe(0)
      expect(backend.attempts).toHaveLength(0)

      assign(backend.item, successor)
      await panel.getByRole('button', { name: copy.send }).click()
      await expect(panel.getByRole('alert')).toContainText(copy.stale)
      await expect(draft).toHaveValue(prompt)
      await panel.getByRole('button', { name: copy.refresh }).click()
      await expect(panel.getByRole('button', { name: copy.send })).toBeDisabled()
      const retarget = panel.getByRole('button', { name: copy.retarget })
      await retarget.click()
      await expect(draft).toHaveValue(prompt)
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
      await panel.getByRole('button', { name: copy.history }).click()
      await expect(panel.getByText(copy.answered, { exact: false })).toBeVisible()
      await expect(panel.getByText(reply, { exact: true })).toBeVisible()
      expect(await panel.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
        true,
      )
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
