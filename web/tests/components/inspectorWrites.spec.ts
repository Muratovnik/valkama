/**
 * The inspector's own writes against the server's answers to them.
 *
 * The planning client runs for real here and only `fetch` is a double, so a
 * refusal reaches the inspector the way the server words it — a status and a
 * `{ error: { code, message } }` body — rather than as an object a test built
 * to look like one.
 */
import { flushPromises } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import { fetchWorkItem } from '@/shared/api/planningApi.ts'
import type { PlanningWorkflow, WorkItem } from '@/shared/api/planningModel.ts'
import { tooltipOf } from '@/shared/ui/tooltipAnchors.ts'
import VMenu from '@/shared/ui/VMenu.vue'

import { getButton, stateOf, workItemFixture } from '../fixtures/workItem.ts'
import { hintOf } from '../support/hint.ts'
import {
  choose,
  DONE,
  json,
  mountInspector,
  serveWrites,
  useInspectorHarness,
} from '../support/inspectorHarness.ts'

// The card asks for its chain on every open; this spec is about something else.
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

/** Choose through the card menu. The browser spec exercises its portalled buttons. */
function takeoverEntry(wrapper: ReturnType<typeof mountInspector>) {
  const menu = wrapper.getComponent({ name: 'InspectorMenu' }).getComponent(VMenu)
  const entry = menu.props('entries').find((option) => option.label === 'Take over')
  if (entry?.kind !== 'action') throw new Error('No takeover in More')
  return entry
}

async function selectTakeover(wrapper: ReturnType<typeof mountInspector>) {
  const entry = takeoverEntry(wrapper)
  expect(entry.disabled).toBeFalsy()
  entry.select()
  await flushPromises()
}

const SUMMARY_REFUSAL =
  '[summary] QA-320 has no closing summary; record what was done and what comes next before closing it'

const transitionPath = '/api/planning/work-item/transition'
const REVIEW = {
  state_id: '00000000-0000-4000-8000-000000000022',
  key: 'verification',
  name: 'Verification',
  category: 'review',
  is_terminal: false,
} as const
const BLOCKED = {
  state_id: '00000000-0000-4000-8000-000000000023',
  key: 'waiting-vendor',
  name: 'Waiting for vendor',
  category: 'blocked',
  is_terminal: false,
} as const

function transitionWorkflow(item: WorkItem): PlanningWorkflow {
  const from = stateOf(item)
  return {
    workflow_id: 'workflow',
    name: 'Task workflow',
    initial_state_id: from.state_id,
    states: [
      { ...from, position: 0 },
      { ...REVIEW, position: 1 },
      { ...BLOCKED, position: 2 },
    ],
    transitions: [REVIEW, BLOCKED].map((state) => ({ from: from.state_id, to: state.state_id })),
  }
}

const transitions = (writes: ReturnType<typeof serveWrites>) =>
  writes.filter((write) => write.path === '/api/planning/work-item/transition')

describe('inspector writes and their refusals', () => {
  useInspectorHarness()

  it('restores a field at the acknowledged revision and never changes the holder', async () => {
    let current = { ...workItemFixture('Owned by another session', 4), claim_ref: 'claude' }
    const writes = serveWrites({
      '/api/planning/work-item/update': (body) => {
        expect(body.expected_revision).toBe(current.revision)
        current = { ...current, labels: body.labels as string[], revision: current.revision + 1 }
        vi.mocked(fetchWorkItem).mockResolvedValue(current)
        return json(current)
      },
    })
    const wrapper = mountInspector(current)
    await flushPromises()
    wrapper.getComponent({ name: 'InspectorFacts' }).vm.$emit('fact', { labels: ['review'] })
    await flushPromises()
    await getButton(wrapper, 'Restore previous labels').trigger('click')
    await flushPromises()
    expect(writes.map((entry) => entry.body)).toEqual([
      { id: current.work_item_id, author: 'user', labels: ['review'], expected_revision: 4 },
      { id: current.work_item_id, author: 'user', labels: [], expected_revision: 5 },
    ])
    expect(current.claim_ref).toBe('claude')
    expect(wrapper.text()).not.toContain('Restore previous labels')
    wrapper.unmount()
  })

  it('keeps an intervening agent edit, explains the refusal and leaves text undo to the editor', async () => {
    const item = workItemFixture('Reranked', 4)
    let current: WorkItem = item
    const writes = serveWrites({
      '/api/planning/work-item/update': (body) => {
        if (body.expected_revision !== current.revision)
          return json(
            { error: { code: 'revision_conflict', message: 'Expected revision 5, found 6' } },
            409,
          )
        current = { ...item, priority: 'urgent', revision: 5 }
        vi.mocked(fetchWorkItem).mockResolvedValue(current)
        return json(current)
      },
    })
    const wrapper = mountInspector(item)
    await flushPromises()
    wrapper.getComponent({ name: 'InspectorFacts' }).vm.$emit('fact', { priority: 'urgent' })
    await flushPromises()
    const editor = wrapper.get('textarea[aria-label="Comment"]')
    const nativeUndo = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'z',
      ctrlKey: true,
    })
    expect(editor.element.dispatchEvent(nativeUndo)).toBe(true)
    expect(writes).toHaveLength(1)
    current = { ...current, priority: 'low', revision: 6, claim_ref: 'agent' }
    vi.mocked(fetchWorkItem).mockResolvedValue(current)
    await getButton(wrapper, 'Restore previous priority').trigger('click')
    await flushPromises()
    expect(writes.map((entry) => entry.body.expected_revision)).toEqual([4, 5])
    expect(wrapper.get('.refusal').text()).toContain('The later edit was kept')
    expect(wrapper.text()).not.toContain('Restore previous priority')
    expect(current.priority).toBe('low')
    expect(current.claim_ref).toBe('agent')
    wrapper.unmount()
  })

  it('does not offer to put a removed label back on a triage task it could accept', async () => {
    const initial = workItemFixture('Triage', 4)
    const item: WorkItem = {
      ...initial,
      labels: ['auto'],
      state: { ...stateOf(initial), key: 'triage', category: 'triage' },
    }
    serveWrites({
      '/api/planning/work-item/update': () => json({ ...item, labels: [], revision: 5 }),
    })
    const wrapper = mountInspector(item)
    await flushPromises()
    wrapper.getComponent({ name: 'InspectorFacts' }).vm.$emit('fact', { labels: [] })
    await flushPromises()
    expect(wrapper.text()).not.toContain('Restore previous labels')
    wrapper.unmount()
  })

  it('shows a refused move in the server’s words, with its next step and a confirmed override', async () => {
    const item = workItemFixture('Close me', 4)
    const writes = serveWrites({
      '/api/planning/work-item/transition': (body) =>
        body.force === true
          ? json({ ...item, open: false, state: DONE, revision: 5 })
          : json({ error: { code: 'workflow_guard', message: SUMMARY_REFUSAL } }, 409),
    })
    const wrapper = mountInspector(item)
    await flushPromises()

    await choose(wrapper, 'done')
    const notice = wrapper.get('.refusal')
    expect(notice.text()).toContain('Moving to “Done” was refused')
    expect(notice.text()).toContain('has no closing summary; record what was done')
    expect(notice.text()).toContain('There is no closing summary')
    expect(wrapper.text()).not.toContain('technical code')
    // The server's sentence is held to a few lines in the pinned head; the whole
    // of it stays in the document behind the toggle.
    const reason = notice.get('.refusal-reason .collapsible-text')
    expect(reason.classes()).toContain('clamped')
    expect(notice.get('.refusal-reason').attributes('style')).toContain('--collapsible-lines: 3')
    expect(reason.text()).toContain('before closing it')

    // The same choice again is a second request, not a no-op on a stale selection.
    await choose(wrapper, 'done')
    expect(transitions(writes)).toHaveLength(2)
    expect(transitions(writes).every((write) => write.body.force === undefined)).toBe(true)

    // Overriding is asked first, and only the second answer sends it.
    await getButton(wrapper, 'Move anyway').trigger('click')
    expect(wrapper.get('.confirm-strip').text()).toContain('against the workflow rules')
    expect(transitions(writes)).toHaveLength(2)
    await wrapper.get('.confirm-strip .confirm-go').trigger('click')
    await flushPromises()
    expect(transitions(writes).at(-1)?.body).toEqual({
      author: 'user',
      id: 'QA-320',
      state: 'done',
      force: true,
    })
    expect(wrapper.find('.refusal').exists()).toBe(false)
    wrapper.unmount()
  })

  it.each([
    {
      target: REVIEW,
      label: 'What should the owner check?',
      field: 'to_check',
      text: 'Open the export.',
    },
    {
      target: BLOCKED,
      label: 'External reason for blocking',
      field: 'reason',
      text: 'Waiting for the vendor.',
    },
  ])('asks for $field before moving to $target.name', async ({ target, label, field, text }) => {
    const item = workItemFixture('Move me', 4)
    const writes = serveWrites({
      [transitionPath]: () => {
        const moved = { ...item, state: target, revision: 5 }
        vi.mocked(fetchWorkItem).mockResolvedValue(moved)
        return json(moved)
      },
    })
    const wrapper = mountInspector(item, { workflow: transitionWorkflow(item) })
    await flushPromises()
    await choose(wrapper, target.key)
    const input = wrapper.get(`textarea[aria-label="${label}"]`)
    await input.setValue('   ')
    await getButton(wrapper, 'Move').trigger('click')
    expect(wrapper.get('[role="alert"]').text()).toContain('Enter')
    expect(writes).toHaveLength(0)

    await input.setValue(` ${text} `)
    await getButton(wrapper, 'Move').trigger('click')
    await flushPromises()
    expect(transitions(writes).map(({ body }) => body)).toEqual([
      { author: 'user', id: item.reference, state: target.key, [field]: text },
    ])
    expect(wrapper.find(`textarea[aria-label="${label}"]`).exists()).toBe(false)
    wrapper.unmount()
  })

  it('keeps the review question and explains a mixed refusal without offering an override', async () => {
    const item = workItemFixture('Review this', 4)
    const writes = serveWrites({
      [transitionPath]: () =>
        json(
          {
            error: {
              code: 'workflow_guard',
              message: '[executor] Claim this work; [summary] Record its outcome',
            },
          },
          409,
        ),
    })
    const wrapper = mountInspector(item, { workflow: transitionWorkflow(item) })
    await flushPromises()
    await choose(wrapper, REVIEW.key)
    const input = wrapper.get<HTMLTextAreaElement>(
      'textarea[aria-label="What should the owner check?"]',
    )
    await input.setValue('Open the export.')
    await getButton(wrapper, 'Move').trigger('click')
    await flushPromises()
    expect(transitions(writes)).toHaveLength(1)
    expect(wrapper.get('.refusal').text()).toContain(
      'Claim this work; [summary] Record its outcome',
    )
    expect(wrapper.text()).not.toContain('Move anyway')
    expect(input.element.value).toBe('Open the export.')
    wrapper.unmount()
  })

  it('carries the review question through the outcome repair', async () => {
    const item = workItemFixture('Review this', 4)
    let reported = false
    const writes = serveWrites({
      [transitionPath]: () => {
        if (!reported)
          return json({ error: { code: 'workflow_guard', message: SUMMARY_REFUSAL } }, 409)
        const moved = { ...item, state: REVIEW, revision: 6 }
        vi.mocked(fetchWorkItem).mockResolvedValue(moved)
        return json(moved)
      },
      '/api/planning/work-item/report': () => {
        reported = true
        return json({ ...item, revision: 5 })
      },
    })
    const wrapper = mountInspector(item, { workflow: transitionWorkflow(item) })
    await flushPromises()
    await choose(wrapper, REVIEW.key)
    await wrapper
      .get('textarea[aria-label="What should the owner check?"]')
      .setValue('Open the export.')
    await getButton(wrapper, 'Move').trigger('click')
    await flushPromises()
    await getButton(wrapper, 'Write the outcome').trigger('click')
    await flushPromises()
    await wrapper.get('textarea[aria-label="What was done"]').setValue('Shipped')
    await wrapper.get('textarea[aria-label="What comes next"]').setValue('Watch it')
    await wrapper.get('.closing-form').trigger('submit')
    await flushPromises()
    expect(transitions(writes).map(({ body }) => body)).toEqual([
      { author: 'user', id: item.reference, state: REVIEW.key, to_check: 'Open the export.' },
      { author: 'user', id: item.reference, state: REVIEW.key, to_check: 'Open the export.' },
    ])
    expect(wrapper.find('.refusal').exists()).toBe(false)
    wrapper.unmount()
  })

  it('takes the guard’s next step to the outcome form, and saving it completes the close', async () => {
    const item = workItemFixture('Close me', 4)
    let summary: unknown = null
    const writes = serveWrites({
      '/api/planning/work-item/transition': () =>
        summary
          ? json({ ...item, open: false, state: DONE, revision: 6 })
          : json({ error: { code: 'workflow_guard', message: SUMMARY_REFUSAL } }, 409),
      '/api/planning/work-item/report': (body) => {
        summary = body.report
        return json({ ...item, revision: 5 })
      },
    })
    const wrapper = mountInspector(item)
    await flushPromises()
    await choose(wrapper, 'done')
    await getButton(wrapper, 'Write the outcome').trigger('click')
    await flushPromises()
    expect(wrapper.find('.refusal').exists()).toBe(false)
    expect(wrapper.text()).toContain('Moving this task to “Done” needs its outcome')
    expect(wrapper.find('textarea[aria-label="Comment"]').exists()).toBe(false)
    await wrapper.get('textarea[aria-label="What was done"]').setValue('Shipped')
    await wrapper.get('textarea[aria-label="What comes next"]').setValue('Watch it')
    await getButton(wrapper, 'Save and close').trigger('click')
    await wrapper.get('.closing-form').trigger('submit')
    await flushPromises()
    expect(writes.at(-2)).toMatchObject({
      path: '/api/planning/work-item/report',
      body: {
        report: { done: 'Shipped', next: 'Watch it' },
        make_current: true,
        expected_revision: 4,
      },
    })
    expect(writes.at(-1)).toMatchObject({
      path: '/api/planning/work-item/transition',
      body: { id: 'QA-320', state: 'done' },
    })
    expect(transitions(writes).at(-1)?.body.force).toBeUndefined()
    expect(wrapper.find('.closing-form').exists()).toBe(false)
    expect(wrapper.find('.refusal').exists()).toBe(false)
    wrapper.unmount()
  })

  it('says what still holds the close once the outcome is saved, and keeps the outcome', async () => {
    const item = workItemFixture('Close me', 4)
    let reported = false
    serveWrites({
      '/api/planning/work-item/transition': () =>
        json(
          {
            error: {
              code: 'workflow_guard',
              message: reported
                ? '[checklist] QA-320 has 1 open checklist step(s)'
                : SUMMARY_REFUSAL,
            },
          },
          409,
        ),
      '/api/planning/work-item/report': () => {
        reported = true
        return json({ ...item, revision: 5 })
      },
    })
    const wrapper = mountInspector(item)
    await flushPromises()
    await choose(wrapper, 'done')
    await getButton(wrapper, 'Write the outcome').trigger('click')
    await flushPromises()
    await wrapper.get('textarea[aria-label="What was done"]').setValue('Shipped')
    await wrapper.get('textarea[aria-label="What comes next"]').setValue('Watch it')
    await wrapper.get('.closing-form').trigger('submit')
    await flushPromises()
    expect(wrapper.find('.closing-form').exists()).toBe(false)
    expect(wrapper.get('.refusal').text()).toContain('open checklist step')
    expect(getButton(wrapper, 'Go to the conditions')).toBeDefined()
    wrapper.unmount()
  })

  it('offers release only on its own claim and a confirmed takeover on anyone else’s', async () => {
    const item = { ...workItemFixture('Held elsewhere', 2), claim_ref: 'claude' }
    const writes = serveWrites({
      '/api/planning/work-item/claim': (body) =>
        json({ ...item, claim_ref: body.release === true ? '' : 'user', revision: 3 }),
    })
    const wrapper = mountInspector(item)
    await flushPromises()

    expect(wrapper.findAll('.write-actions button')).toHaveLength(0)
    await selectTakeover(wrapper)
    expect(wrapper.get('.confirm-strip').text()).toContain('claude holds this work')
    expect(takeoverEntry(wrapper).disabled).toBe(true)
    expect(writes).toHaveLength(0)

    vi.mocked(fetchWorkItem).mockResolvedValue({ ...item, claim_ref: 'user', revision: 3 })
    await wrapper.get('.confirm-strip .confirm-go').trigger('click')
    await flushPromises()
    expect(writes.at(-1)?.body).toEqual({ author: 'user', id: 'QA-320', force: true })
    expect(wrapper.findAll('.write-actions button').map((button) => button.text())).toEqual([
      'Release',
    ])

    vi.mocked(fetchWorkItem).mockResolvedValue({ ...item, claim_ref: '', revision: 4 })
    await getButton(wrapper, 'Release').trigger('click')
    await flushPromises()
    expect(writes.at(-1)?.body).toEqual({ author: 'user', id: 'QA-320', release: true })
    expect(wrapper.findAll('.write-actions button').map((button) => button.text())).toEqual([
      'Claim',
    ])
    wrapper.unmount()
  })

  it('drops the old question and a delayed menu selection when the holder changes', async () => {
    const item = { ...workItemFixture('Changing hands', 2), claim_ref: 'claude' }
    const writes = serveWrites({})
    const wrapper = mountInspector(item)
    await flushPromises()
    const previous = takeoverEntry(wrapper)
    await selectTakeover(wrapper)
    expect(wrapper.get('.confirm-strip').text()).toContain('claude holds this work')

    vi.mocked(fetchWorkItem).mockResolvedValue({ ...item, claim_ref: 'codex', revision: 3 })
    await wrapper.setProps({ refreshToken: 1 })
    await flushPromises()
    expect(wrapper.find('.confirm-strip').exists()).toBe(false)
    previous.select()
    await flushPromises()
    expect(wrapper.find('.confirm-strip').exists()).toBe(false)
    await selectTakeover(wrapper)
    expect(wrapper.get('.confirm-strip').text()).toContain('codex holds this work')
    expect(writes).toHaveLength(0)
    wrapper.unmount()
  })

  it('takes a stale claim over as a plain claim, with nothing to confirm', async () => {
    const item: WorkItem = {
      ...workItemFixture('Abandoned', 2),
      claim_ref: 'codex',
      claim_state: 'stale',
      claim: {
        holder: 'codex',
        state: 'stale',
        session_id: '019a3c2e-0001-7c11-9e0f-2f4b6d8a1c3e',
        agent_id: null,
        source: 'codex-meta',
        acquired_at: '2026-08-01T10:00:00.000Z',
        last_seen: '2026-08-02T10:00:00Z',
        expires_at: null,
      },
    }
    const writes = serveWrites({
      '/api/planning/work-item/claim': () =>
        json({ ...item, claim_ref: 'user', claim_state: 'unconfirmed', revision: 4 }),
    })
    const wrapper = mountInspector(item)
    await flushPromises()

    // A lease nobody is behind any more is a warning dot on the holder, and the holder's
    // hint names it whole and says why. The name is on the line, so the hint says it only
    // while the line cuts it.
    const lease = wrapper.get('.card-holder [data-dimension="claim-lease"]')
    expect(lease.attributes('data-state')).toBe('stale')
    expect(lease.attributes('data-tone')).toBe('warning')
    expect(hintOf(wrapper.get('.card-holder-name'))).toBe(
      'Claim: Stale — the session behind it is gone',
    )
    expect(tooltipOf(wrapper.get('.card-holder-name').element)?.words).toBe('codex')
    expect(wrapper.findAll('.write-actions button')).toHaveLength(0)

    vi.mocked(fetchWorkItem).mockResolvedValue({
      ...item,
      claim_ref: 'user',
      claim_state: 'unconfirmed',
      claim: {
        holder: 'user',
        state: 'unconfirmed',
        session_id: null,
        agent_id: null,
        source: 'browser',
        acquired_at: '2026-08-27T18:00:00.000Z',
        last_seen: null,
        expires_at: null,
      },
      revision: 4,
    })
    await selectTakeover(wrapper)
    await flushPromises()
    expect(wrapper.find('.confirm-strip').exists()).toBe(false)
    expect(writes.map((write) => write.body)).toEqual([{ author: 'user', id: 'QA-320' }])
    // The owner's own claim has no session behind it by design, so no lease is shown.
    expect(wrapper.find('[data-dimension="claim-lease"]').exists()).toBe(false)
    expect(wrapper.findAll('.write-actions button').map((button) => button.text())).toEqual([
      'Release',
    ])
    wrapper.unmount()
  })

  it('shows a live lease with its expiry and a takeover that still asks first', async () => {
    const item: WorkItem = {
      ...workItemFixture('Held live', 2),
      claim_ref: 'codex',
      claim_state: 'live',
      claim: {
        holder: 'codex',
        state: 'live',
        session_id: '019a3c2e-0001-7c11-9e0f-2f4b6d8a1c3e',
        agent_id: null,
        source: 'codex-meta',
        acquired_at: '2026-08-27T17:00:00.000Z',
        last_seen: '2026-08-27T18:00:00Z',
        expires_at: '2026-09-10T18:00:00Z',
      },
    }
    const writes = serveWrites({})
    const wrapper = mountInspector(item)
    await flushPromises()

    // A live lease is no warning: it is the holder's hint, which never says the name again.
    expect(wrapper.find('[data-dimension="claim-lease"]').exists()).toBe(false)
    const holder = wrapper.get('.card-holder-value')
    // The date is the activity format, which this harness's i18n leaves blank.
    expect(hintOf(holder.get('.card-holder-name'))).toMatch(
      /^Claim: Live — until .*, unless the session shows a sign of life$/u,
    )
    expect(holder.text()).toContain('unless the session shows a sign of life')
    await selectTakeover(wrapper)
    expect(wrapper.get('.confirm-strip').text()).toContain('codex holds this work')
    expect(writes).toHaveLength(0)
    wrapper.unmount()
  })
})
