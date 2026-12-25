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

import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import InspectorWatches from '@/widgets/work-item-inspector/components/InspectorWatches.vue'

import { fetchWorkItem } from '@/shared/api/planningApi.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import { validatePlanningWorkItemPayload } from '@/shared/api/platformPlanningPayload.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'

import cardWatched from '../fixtures/server/card-watched.json'
import { getButton, workItemFixture } from '../fixtures/workItem.ts'
import {
  json,
  mountInspector,
  serveWrites,
  useInspectorHarness,
} from '../support/inspectorHarness.ts'
import { broken, scripted } from '../support/scriptWatches.ts'
import type { Watch } from '../support/scriptWatches.ts'
import { namedSession, sessionNamesAnswer } from '../support/sessionNames.ts'

vi.mock('@/shared/api/planningChainApi.ts', async () => {
  const { noChainModule } = await import('../support/noChain.ts')
  return noChainModule()
})

vi.mock('@/shared/api/planningApi.ts', async (load) => ({
  ...(await load<typeof import('@/shared/api/planningApi.ts')>()),
  fetchWorkItem: vi.fn(),
}))

const CANCEL = '/api/planning/work-item/watch/cancel'
const SESSION = '0f1e2d3c-4b5a-4968-8778-000000000001'
const OTHER = '0f1e2d3c-9999-4968-8778-000000000002'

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

const REVOKE = '/api/planning/work-item/watch/revoke-script'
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
      'Returns the task to triage and wakes the session that set it and those holding the task',
    )
    expect(first.text()).toMatch(/Waits until Dec 12, /u)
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

const said = (wrapper: ReturnType<typeof mountInspector>) =>
  wrapper.get('[data-watch-part="script"]').text()

describe('a watch that waits on a script', () => {
  useInspectorHarness()

  it.each<[string, Watch, RegExp]>([
    ['its approval', scripted({ state: 'asked', result: null }), /^Waits for your approval/u],
    ['its first run', scripted({ result: null, ran_at: null }), /has not run yet$/u],
    ['its condition', scripted({}), /^Last run Dec 10, .*the condition has not come$/u],
    ['its next run after an error', scripted({ result: { code: 2, failure: null } }), /code 2$/u],
    ['a runner that stopped', scripted({ runner_stopped: true }), /stopped; its last pass was/u],
    [
      'a runner that never passed',
      scripted({ runner_stopped: true, runner_passed_at: null }),
      /has never passed\. Settings, under Diagnostics, say how to start it$/u,
    ],
  ])('says when it waits for %s', async (_what, watch, words) => {
    serveWrites({})
    const wrapper = mountInspector(watched(watch))
    await flushPromises()
    expect(said(wrapper)).toMatch(words)
    wrapper.unmount()
  })

  it('says how a broken one broke, with what it wrote as text, and offers no act', async () => {
    serveWrites({})
    const wrapper = mountInspector(watched(broken('<b>no</b> **such** host', SIGNAL.watch_id)))
    await flushPromises()
    expect(said(wrapper)).toBe('the script broke 3 times in a row: it exited 2')
    expect(wrapper.get('.watch-written').text()).toBe('<b>no</b> **such** host')
    // It waits for nothing any more, so no end of the wait is said.
    expect(wrapper.find('.watch-until').exists()).toBe(false)
    const names = rows(wrapper)[0]
      .findAll('button')
      .map((button) => button.text())
    expect(names).toEqual(['What the script wrote (untrusted text)'])
    wrapper.unmount()
  })

  it('takes an approval back only after asking, and offers it for an approved one alone', async () => {
    const writes = serveWrites({ [REVOKE]: () => json(scripted({ state: 'revoked' })) })
    const watch = scripted({})
    const wrapper = mountInspector(
      watched(watch, scripted({ state: 'asked' }, { watch_id: SIGNAL.watch_id })),
    )
    await flushPromises()
    const revokes = wrapper
      .findAll('button')
      .filter((button) => button.text() === 'Take the approval back')
    expect(revokes).toHaveLength(1)
    await revokes[0].trigger('click')
    expect(wrapper.get('.confirm-strip').text()).toContain('Every watch that waits on it ends')
    expect(writes).toHaveLength(0)
    await wrapper.get('.confirm-strip .confirm-go').trigger('click')
    await flushPromises()
    expect(writes).toEqual([
      { path: REVOKE, body: { author: 'user', id: 'QA-320', watch_id: watch.watch_id } },
    ])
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
  const i18n = createAppI18n(locale)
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
