/**
 * The watches waiting on a card, on Overview, and the owner's cancel of one.
 *
 * What a row says is the specification's: the condition, the action, who set it and until when;
 * the owner may cancel any. The planning client runs for real and only `fetch` is a double, so
 * the cancel leaves as the server receives it and its refusal arrives as the server words one.
 *
 * The condition is said in the interface's language from the key and values the server sends
 * beside its English (`InspectorWatches.vue`): on the card the server answered
 * (`card-watched.json`), the English an agent reads, and the same condition in Russian.
 */
import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import InspectorWatches from '@/widgets/work-item-inspector/components/InspectorWatches.vue'

import { fetchWorkItem } from '@/shared/api/planningApi.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import { validatePlanningWorkItemPayload } from '@/shared/api/platformPlanningPayload.ts'
import { messages, pluralRules } from '@/shared/i18n/index.ts'

import cardWatched from '../fixtures/server/card-watched.json'
import { getButton, workItemFixture } from '../fixtures/workItem.ts'
import {
  json,
  mountInspector,
  serveWrites,
  useInspectorHarness,
} from '../support/inspectorHarness.ts'
import { namedSession, sessionNamesAnswer } from '../support/sessionNames.ts'

vi.mock('@/shared/api/planningChainApi.ts', async () => {
  const { noChainModule } = await import('../support/noChain.ts')
  return noChainModule()
})

vi.mock('@/shared/api/executionApi.ts', async (load) => ({
  ...(await load<typeof import('@/shared/api/executionApi.ts')>()),
  fetchExecutionHistory: vi.fn(),
}))

vi.mock('@/shared/api/planningApi.ts', async (load) => ({
  ...(await load<typeof import('@/shared/api/planningApi.ts')>()),
  fetchWorkItem: vi.fn(),
}))

const CANCEL = '/api/planning/work-item/watch/cancel'
const SESSION = '0f1e2d3c-4b5a-4968-8778-000000000001'
const OTHER = '0f1e2d3c-9999-4968-8778-000000000002'
type Watch = NonNullable<WorkItem['watches']>[number]

const SILENCE: Watch = {
  watch_id: '00000000-0000-4000-8000-000000000086',
  on: 'silence',
  condition: 'when QA-320 stands 2 days with nothing new',
  condition_message: {
    key: 'silence',
    values: { reference: 'QA-320', question: null, days: 2 },
  },
  action: 'to_triage',
  wakes: 'all',
  by: { session_id: SESSION, agent_id: null },
  since: '2026-12-09T12:00:00Z',
  expires_at: '2026-12-12T12:00:00Z',
  state: 'waiting',
}
const SIGNAL: Watch = {
  ...SILENCE,
  watch_id: '00000000-0000-4000-8000-000000000087',
  on: 'signal',
  condition: 'on the signal build-done',
  condition_message: { key: 'signal', values: { signal: 'build-done' } },
  action: 'wake',
  wakes: 'setter',
  by: { session_id: OTHER, agent_id: 'a7f3c19e0b2d4e51' },
}

const watched = (...watches: Watch[]): WorkItem => ({
  ...workItemFixture('Watched', 4),
  watches,
})
const rows = (wrapper: ReturnType<typeof mountInspector>) => wrapper.findAll('[data-watch]')

describe('the watches waiting on a card', () => {
  useInspectorHarness()

  it('lists each by its condition, what it does, until when and who set it', async () => {
    serveWrites({})
    const wrapper = mountInspector(watched(SILENCE, SIGNAL))
    await flushPromises()

    expect(wrapper.text()).toContain('Watches')
    expect(rows(wrapper)).toHaveLength(2)
    const [first, second] = rows(wrapper)
    expect(first.attributes('data-watch')).toBe(SILENCE.watch_id)
    expect(first.text()).toContain('when QA-320 stands 2 days with nothing new')
    expect(first.text()).toContain(
      'Returns the card to triage and wakes the session that set it and those holding the card',
    )
    const expires = new Date(SILENCE.expires_at).toLocaleString('en', {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
    expect(first.text()).toContain(`waits until ${expires}`)
    expect(first.text()).toContain('set by session')
    expect(first.text()).not.toContain('0f1e2d3c')

    expect(second.text()).toContain('on the signal build-done')
    expect(second.text()).toContain('Wakes the session that set it')
    expect(second.text()).not.toContain('holding the card')
    expect(second.text()).toContain('set by subagent a7f3c19e of session')
    expect(second.text()).not.toContain('0f1e2d3c')
    wrapper.unmount()
  })

  it('says who set it by the conversation, and still that it set it, once that has a name', async () => {
    const names = [SESSION, OTHER].map((id, at) => namedSession(id, { title: `Work ${at + 1}` }))
    vi.stubGlobal('fetch', async () => sessionNamesAnswer(names))
    const wrapper = mountInspector(watched(SILENCE, SIGNAL))
    await flushPromises()
    const said = wrapper.findAll('.watch-by').map((by) => by.text().replaceAll(/\s+/gu, ' '))
    expect(said).toEqual(['set by session Work 1', 'set by subagent a7f3c19e of session Work 2'])
    wrapper.unmount()
  })

  it('stands absent while no watch waits', async () => {
    serveWrites({})
    const wrapper = mountInspector(watched())
    await flushPromises()
    expect(rows(wrapper)).toHaveLength(0)
    expect(wrapper.text()).not.toContain('Watches')
    wrapper.unmount()
  })

  it('asks before the owner’s cancel, sends it, and drops the row on the read after it', async () => {
    const writes = serveWrites({
      [CANCEL]: () => json({ ...SILENCE, state: 'cancelled', outcome: 'cancelled by the owner' }),
    })
    const wrapper = mountInspector(watched(SILENCE, SIGNAL))
    await flushPromises()

    await getButton(wrapper, `Cancel the watch: ${SILENCE.condition}`).trigger('click')
    const question = wrapper.get('[data-watch] .confirm-strip')
    expect(question.text()).toContain('It will not fire, and nobody is woken about it.')
    expect(writes).toHaveLength(0)

    // «Keep it» sends nothing and takes the question away.
    await question.get('.confirm-cancel').trigger('click')
    expect(wrapper.find('[data-watch] .confirm-strip').exists()).toBe(false)
    expect(writes).toHaveLength(0)

    await getButton(wrapper, `Cancel the watch: ${SILENCE.condition}`).trigger('click')
    vi.mocked(fetchWorkItem).mockResolvedValue({ ...watched(SIGNAL), revision: 5 })
    await wrapper.get('[data-watch] .confirm-strip .confirm-go').trigger('click')
    await flushPromises()

    expect(writes).toEqual([
      { path: CANCEL, body: { author: 'user', id: 'QA-320', watch_id: SILENCE.watch_id } },
    ])
    expect(rows(wrapper).map((row) => row.attributes('data-watch'))).toEqual([SIGNAL.watch_id])
    expect(wrapper.find('.refusal').exists()).toBe(false)
    wrapper.unmount()
  })

  it('shows a refused cancel in the server’s words, in the card’s band', async () => {
    const reason = `the watch ${SILENCE.watch_id} is fired`
    serveWrites({
      [CANCEL]: () => json({ error: { code: 'watch_not_found', message: reason } }, 404),
    })
    const wrapper = mountInspector(watched(SILENCE))
    await flushPromises()

    await getButton(wrapper, `Cancel the watch: ${SILENCE.condition}`).trigger('click')
    await wrapper.get('[data-watch] .confirm-strip .confirm-go').trigger('click')
    await flushPromises()

    const notice = wrapper.get('.refusal')
    expect(notice.text()).toContain('The watch was not cancelled')
    expect(notice.text()).toContain(reason)
    wrapper.unmount()
  })

  it('offers no cancel on a card the client cannot change', async () => {
    serveWrites({})
    const wrapper = mountInspector(watched(SILENCE), { writable: false })
    await flushPromises()
    expect(rows(wrapper)).toHaveLength(1)
    expect(rows(wrapper)[0].findAll('button[aria-label^="Cancel the watch"]')).toHaveLength(0)
    wrapper.unmount()
  })
})

/** The card the server answered with a watch waiting, its item read as the card reads it. */
function serverItem() {
  const card = validatePlanningWorkItemPayload(cardWatched)
  if (card.state.status !== 'ready') throw new Error('the card read is not ready')
  return card.state.payload.work_item
}

function mountWatches(locale: 'en' | 'ru') {
  const activity = { year: 'numeric', month: 'short', day: '2-digit', timeZone: 'UTC' } as const
  const i18n = createI18n({
    legacy: false,
    locale,
    messages,
    pluralRules,
    datetimeFormats: { en: { activity }, ru: { activity } },
  })
  return mount(InspectorWatches, {
    global: { plugins: [i18n] },
    props: { item: serverItem(), writable: true },
  })
}

const conditions = (wrapper: ReturnType<typeof mountWatches>) =>
  wrapper.findAll('[data-watch-part="condition"]').map((part) => part.text())

describe('a watch’s condition in the reader’s language', () => {
  it('reads in English as the server wrote it for an agent', () => {
    const wrapper = mountWatches('en')
    expect(conditions(wrapper)).toEqual(['when MAIN-40 stands 2 days with nothing new'])
  })

  it('reads in Russian in the interface’s words, in the row and in its cancel', () => {
    const wrapper = mountWatches('ru')
    const said = 'когда в MAIN-40 2 дня не будет ничего нового'
    expect(conditions(wrapper)).toEqual([said])
    expect(wrapper.get('[data-watch] button').attributes('aria-label')).toBe(
      `Снять наблюдатель: ${said}`,
    )
  })
})
