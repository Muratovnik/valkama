/**
 * A refusal the interface has no words for, read in Russian: the place says it in Russian and keeps
 * the service's English closed under it (`FailureAnswer`).
 */
import { createPinia } from 'pinia'
import { defineComponent, h, ref } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'

import SettingsPrices from '@/pages/settings/components/SettingsPrices.vue'

import InspectorConditionAdd from '@/widgets/work-item-inspector/components/InspectorConditionAdd.vue'
import InspectorRelations from '@/widgets/work-item-inspector/components/InspectorRelations.vue'
import InspectorRenameDialog from '@/widgets/work-item-inspector/components/InspectorRenameDialog.vue'
import InspectorTriageDecision from '@/widgets/work-item-inspector/components/InspectorTriageDecision.vue'

import { draftOf } from '@/features/space-window/spaceDraft.ts'
import { provideSpaceWindow } from '@/features/space-window/spaceWindowHost.ts'
import { useSpaceWindowForm } from '@/features/space-window/useSpaceWindowForm.ts'

import { validateWorkItemRecord } from '@/shared/api/planningModel.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'
import { failureSentence } from '@/shared/lib/failureWords.ts'
import { provideSpaceNames } from '@/shared/lib/spaceNames.ts'
import DialogFrame from '@/shared/ui/DialogFrame.vue'
import FailureAnswer from '@/shared/ui/FailureAnswer.vue'

import { workItem } from '../browser/planningFixtures.ts'
import { stateOf, workItemFixture } from '../fixtures/workItem.ts'
import { stubAccountNames } from '../support/accountNames.ts'
import { stubAnalyticsReads } from '../support/analyticsReads.ts'
import { answerIn } from '../support/failureAnswer.ts'
import { modelPrices } from '../support/modelPrices.ts'
import { withSecurityBootstrap } from '../support/request.ts'
import { quota } from '../support/seenAccounts.ts'
import { mountAlerts, serve, STORED } from '../support/settingsAlerts.ts'
import { mountAccounts, statusOf } from './settingsAccountsHost.ts'

const ANSWER = 'the item names a thing this service does not hold'
const refuse = (code = 'invalid_request', status = 400) =>
  vi.stubGlobal(
    'fetch',
    withSecurityBootstrap(() =>
      Promise.resolve(Response.json({ error: { code, message: ANSWER } }, { status })),
    ),
  )
const plugins = () => [createPinia(), createAppI18n('ru')]

afterEach(() => vi.unstubAllGlobals())

/** The sentence is Russian alone, and the answer is there, closed. */
function said(sentence: string, answer: { get: ReturnType<typeof mount>['get'] }) {
  expect(sentence).toContain('Сервис отклонил действие')
  expect(sentence).not.toMatch(/[A-Za-z]{3}/u)
  expect(answer.get('button').attributes('aria-expanded')).toBe('false')
  expect(answer.get('button').text()).toBe('Ответ сервиса')
  expect(answer.get('[lang="en"]').text()).toBe(ANSWER)
}

it('a decision in triage', async () => {
  refuse()
  const item = workItemFixture('Needs a decision', 7)
  item.triage_stack = { seen_at: null, seen_by: null }
  item.state = { ...stateOf(item), category: 'triage', key: 'triage', name: 'Triage' }
  const card = mount(InspectorTriageDecision, {
    props: { item, busy: false, place: { position: 1, total: 1 } },
    global: { plugins: plugins() },
  })
  await card.get('button').trigger('click')
  await flushPromises()
  said(card.get('[role="alert"]').text(), card.getComponent(FailureAnswer))
})

it('a link taken off a card', async () => {
  refuse()
  const item = validateWorkItemRecord({ ...structuredClone(workItem), summary_comment_id: null })
  const card = mount(InspectorRelations, {
    props: { item, writable: true, reread: () => Promise.resolve() },
    global: { plugins: plugins(), stubs: { RelatedWorkPicker: true } },
  })
  await card.get('.link-remove').trigger('click')
  await flushPromises()
  said(card.get('[role="alert"]').text(), card.getComponent(FailureAnswer))
})

it('a field of the card saved', async () => {
  refuse()
  const dialog = mount(InspectorRenameDialog, {
    props: { item: workItemFixture('Old name', 7), reread: () => Promise.resolve() },
    global: { plugins: plugins(), stubs: { teleport: true } },
  })
  await dialog.get('input, textarea').setValue('New name')
  dialog.getComponent(DialogFrame).vm.$emit('submit')
  await flushPromises()
  said(dialog.get('[role="alert"]').text(), dialog.getComponent(FailureAnswer))
})

it('conditions added on the card', async () => {
  refuse()
  const card = mount(InspectorConditionAdd, {
    props: {
      item: workItemFixture('Old name', 7),
      writable: true,
      reread: () => Promise.resolve(),
    },
    global: { plugins: plugins() },
  })
  await card.get('button').trigger('click')
  await card.get('textarea').setValue('Итоги сходятся')
  await card.get('form').trigger('submit')
  await flushPromises()
  const field = card.get('textarea')
  const words = field.attributes('aria-describedby')?.split(' ').at(-1)
  said(card.get(`#${words}`).text(), card.getComponent(FailureAnswer))
})

it('the space window', async () => {
  refuse('reason_from_later', 409)
  const main = { data_scope_id: 'main', space_key: 'MAIN', name: 'Main' }
  const Form = defineComponent({
    setup: () => useSpaceWindowForm(ref(null), vi.fn()),
    render: () => h('div'),
  })
  const root = mount(
    {
      components: { Form },
      template: '<Form />',
      setup() {
        provideSpaceWindow(() => 'main', vi.fn())
        provideSpaceNames(ref([main]))
      },
    },
    { global: { plugins: plugins() } },
  )
  const form = root.getComponent(Form).vm
  const current = draftOf(
    main,
    {
      planning_space_id: '11111111-1111-4111-8111-111111111111',
      key: 'MAIN',
      name: 'Main',
      key_locked: true,
      work_items: 1,
    },
    [],
  )
  form.origin = current.origin
  form.draft = { ...current.draft, name: 'Другое имя' }
  form.save()
  await flushPromises()
  expect(form.error).toMatchObject({ answer: ANSWER })
  expect(failureSentence(form.error)).toBe('Ничего не изменено: сервер отклонил запрос.')
})

it('the alerts: a refused change, and a check that failed', async () => {
  const { held } = serve({
    holdWrites: true,
    initial: { ...STORED, locale: 'ru' },
    status: () => ({
      body: {
        shortcut: true,
        windows: { state: 'failed', setting: null, reason: 'no answer in time' },
        helper: true,
        autostart: 'disabled',
      },
    }),
  })
  const page = await mountAlerts('ru')
  expect(page.text()).toContain('Не удалось узнать у Windows об оповещениях.')
  expect(answerIn(page)).toBe('no answer in time')
  await page.get('[role="switch"]').trigger('click')
  await flushPromises()
  held[0]?.release({ body: { error: { code: 'refused', message: ANSWER } }, status: 400 })
  await flushPromises()
  said(page.get('[role="alert"]').text(), page.getComponent(FailureAnswer))
})

it('the list of model prices that did not answer', async () => {
  const failure = { at: '2030-03-05T12:00:00Z', reason: 'HTTP 503' }
  vi.stubGlobal(
    'fetch',
    withSecurityBootstrap(() => Promise.resolve(Response.json(modelPrices({ failure })))),
  )
  const page = mount(SettingsPrices, { global: { plugins: plugins() } })
  await flushPromises()
  expect(page.get('[role="alert"]').text()).toMatch(
    /^Не удалось прочитать список LiteLLM \([^)]*\)\. Цены остались прежними\.$/u,
  )
  expect(answerIn(page)).toBe('HTTP 503')
  page.unmount()
})

it('the accounts whose usage could not be read', async () => {
  stubAnalyticsReads(
    () => ({ status: 503, body: { error: { code: 'busy', message: ANSWER } } }),
    quota,
  )
  stubAccountNames({})
  const page = await mountAccounts('ru')
  expect(statusOf(page).text()).toContain(
    'Не удалось прочитать историю работы. Локальный сервис не завершил запрос.',
  )
  expect(statusOf(page).text()).not.toMatch(/[A-Za-z]{3}/u)
  expect(answerIn(page)).toBe(`HTTP 503: ${ANSWER}`)
  page.unmount()
})
