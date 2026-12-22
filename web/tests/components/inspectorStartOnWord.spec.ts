/**
 * An accepted goal whose start is left to the person's own word, on its card. The state's menu
 * leaves it so, at once and asking nothing; while it waits, the card says since when beside the
 * state, with «Start» there, and once started says it no longer. The planning client runs for real
 * and only `fetch` is a double, so what is checked is the write the server gets: a person's press
 * is their word, and quotes nobody.
 */
import { flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { fetchWorkItem } from '@/shared/api/planningApi.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'

import { getButton, workItemFixture } from '../fixtures/workItem.ts'
import {
  choose,
  json,
  mountInspector,
  serveWrites,
  useInspectorHarness,
  workflowFor,
} from '../support/inspectorHarness.ts'
import { present } from '../support/present.ts'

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

const task = workItemFixture('Exports', 4)
const goal = (change: Partial<WorkItem> = {}): WorkItem => ({
  ...task,
  kind: 'goal',
  state: null,
  container_state: 'not_started',
  start_on_word: null,
  ...change,
})
const waiting = () =>
  goal({
    revision: 5,
    start_on_word: {
      request_id: '00000000-0000-4000-8000-000000000077',
      revision: 1,
      since: '2026-12-22T00:00:00Z',
    },
  })

type Wrapper = ReturnType<typeof mountInspector>
const open: Wrapper[] = []
afterEach(() => {
  for (const wrapper of open.splice(0)) wrapper.unmount()
})

/** The card of `before`, which the server answers a write to with `after`. */
async function card(before: WorkItem, after: WorkItem = before) {
  const writes = serveWrites({
    '/api/planning/work-item/apply': () => {
      vi.mocked(fetchWorkItem).mockResolvedValue(after)
      return json({ ok: true })
    },
  })
  const wrapper = mountInspector(before, { workflow: workflowFor(task) })
  open.push(wrapper)
  await flushPromises()
  return { wrapper, writes }
}
const wait = (wrapper: Wrapper) => wrapper.find('[data-hindrance="on-word"]')
const actions = (wrapper: Wrapper) => {
  const menu = wrapper.findAllComponents({ name: 'ChoiceSelect' })
  const state = present(
    menu.find((found) => found.classes('card-state')),
    'the menu of the state',
  )
  return (state.props('options') as { label: string }[]).map(({ label }) => label)
}

describe('an accepted goal left to the person’s word', () => {
  useInspectorHarness()

  it('is left so from the menu of its state, and then says since when it waits', async () => {
    const { wrapper, writes } = await card(goal(), waiting())
    expect(wait(wrapper).exists()).toBe(false)
    expect(actions(wrapper)).toContain('Start only on my word')
    await choose(wrapper, 'action:hold')
    expect(writes).toEqual([
      {
        path: '/api/planning/work-item/apply',
        body: { id: task.reference, author: 'user', start: { when: 'word' } },
      },
    ])
    expect(wait(wrapper).text()).toBe(
      'Waits for your word since December 22. Agents take no work under it.',
    )
    // It waits already, so the menu does not offer it again.
    expect(actions(wrapper)).not.toContain('Start only on my word')
  })

  it('starts on the button beside the wait, which is then gone', async () => {
    const { wrapper, writes } = await card(waiting(), goal({ revision: 6 }))
    expect(wait(wrapper).exists()).toBe(true)
    await getButton(wrapper, 'Start').trigger('click')
    await flushPromises()
    expect(writes.map(({ body }) => body.start)).toEqual([{ when: 'now' }])
    expect(wait(wrapper).exists()).toBe(false)
    expect(wrapper.findAll('button').map((button) => button.text())).not.toContain('Start')
  })

  it('does not wait for a word while it awaits its close to be confirmed', async () => {
    const { wrapper } = await card(goal({ container_state: 'awaiting_confirmation' }))
    expect(actions(wrapper)).toContain('Confirm close')
    expect(actions(wrapper)).not.toContain('Start only on my word')
  })
})
