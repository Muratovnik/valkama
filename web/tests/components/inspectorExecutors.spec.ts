/**
 * Which conversation the card names: its holder's in the head, on finished work too, and each
 * agent with its parent. How a conversation is drawn and opened is `sessionLink.spec.ts`; here
 * it is who a card names, and that what stood around the holder stayed.
 */
import { createPinia } from 'pinia'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import InspectorAgents from '@/widgets/work-item-inspector/components/InspectorAgents.vue'
import InspectorFacts from '@/widgets/work-item-inspector/components/InspectorFacts.vue'

import type { Executor } from '@/shared/api/executorModel.ts'
import type { WorkItem, WorkItemAgent } from '@/shared/api/planningModel.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'
import SessionLink from '@/shared/ui/SessionLink.vue'

import { stateOf, workItemFixture } from '../fixtures/workItem.ts'

const SESSION = '6f1c2a8e-0000-4000-8000-000000000001'
const executor: Executor = {
  session: SESSION,
  agent: null,
  opened_in: 'ide',
  opened_host: 'vscode',
  family: 'claude',
  state: 'ended',
}
const nobody: Executor = {
  session: null,
  agent: null,
  opened_in: '',
  opened_host: '',
  family: '',
  state: 'none',
}

const claim = {
  holder: `claude (session ${SESSION})`,
  state: 'live',
  session_id: SESSION,
  agent_id: null,
  source: 'hook',
  acquired_at: null,
  last_seen: null,
  expires_at: null,
} as const

function plugins() {
  const i18n = createAppI18n('en')
  return [createPinia(), i18n]
}

function facts(item: WorkItem) {
  return mount(InspectorFacts, {
    props: { busy: false, item, workflow: null, writable: false },
    global: { plugins: plugins() },
  })
}

function closed(item: WorkItem): WorkItem {
  return {
    ...item,
    open: false,
    state: { ...stateOf(item), category: 'completed', is_terminal: true },
  }
}

beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('{}', { status: 200 })),
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the holder in the head', () => {
  it('is the conversation of the claim, with the sign of what it does', async () => {
    const wrapper = facts({
      ...workItemFixture('Held', 1),
      claim_ref: claim.holder,
      claim: { ...claim, executor },
    })
    await flushPromises()
    expect(wrapper.getComponent(SessionLink).props()).toMatchObject({
      client: 'claude',
      fallback: 'claude',
      live: true,
      session: SESSION,
    })
  })

  it('keeps the dot that says nobody is behind a stale lease beside the name', () => {
    const wrapper = facts({
      ...workItemFixture('Stale', 1),
      claim_ref: claim.holder,
      claim_state: 'stale',
      claim: { ...claim, state: 'stale', executor },
    })
    // What a session nobody is behind does now is unknown.
    expect(wrapper.getComponent(SessionLink).props()).toMatchObject({
      live: false,
      session: SESSION,
    })
    expect(wrapper.find('.card-holder .card-holder-stale').exists()).toBe(true)
  })

  it('stays text where the claim has no session, as a person’s has none', () => {
    const wrapper = facts({
      ...workItemFixture('Mine', 1),
      claim_ref: 'the owner',
      claim: { ...claim, holder: 'the owner', session_id: null, executor: nobody },
    })
    expect(wrapper.findComponent(SessionLink).exists()).toBe(false)
    expect(wrapper.get('.card-holder').text()).toContain('the owner')
  })

  it('is «You» where the reader holds it', () => {
    const wrapper = facts({
      ...workItemFixture('Mine', 1),
      claim_ref: 'user',
      claim: { ...claim, holder: 'user', session_id: null, executor: nobody },
    })
    expect(wrapper.get('.card-holder-name').text()).toBe('You')
  })

  it('on finished work is whoever last held it, said as history', async () => {
    const wrapper = facts(
      closed({
        ...workItemFixture('Done', 1),
        last_claim_ref: claim.holder,
        last_claim_executor: executor,
      }),
    )
    await flushPromises()
    expect(wrapper.get('.card-holder-label').text()).toBe('Held by')
    expect(wrapper.getComponent(SessionLink).props()).toMatchObject({
      live: false,
      session: SESSION,
    })
  })

  it('on finished work with nobody to reach stays the sentence it was', () => {
    const wrapper = facts(
      closed({
        ...workItemFixture('Done', 1),
        last_claim_ref: 'the owner',
        last_claim_executor: nobody,
      }),
    )
    expect(wrapper.findComponent(SessionLink).exists()).toBe(false)
    expect(wrapper.get('.card-holder-label').text()).toBe('Held by')
    expect(wrapper.get('.card-holder-name').text()).toBe('the owner')
  })
})

describe('an agent on the card', () => {
  const agent: WorkItemAgent = {
    agent_id: 'a4d2c8f1e0b3a297',
    session_id: SESSION,
    agent_type: 'general-purpose',
    label: '',
    started_at: '2026-08-13T08:00:00Z',
    last_activity_at: '2026-08-13T08:29:00Z',
    ended_at: null,
    steps: [],
    link: 'exact',
    coordinator_items: null,
  }

  function agents(listed: WorkItemAgent[]) {
    return mount(InspectorAgents, {
      props: { agents: listed },
      global: { plugins: plugins() },
    })
  }

  it('is one of its parent’s conversation, which stands over it', () => {
    const wrapper = agents([{ ...agent, executor: { ...executor, agent: agent.agent_id } }])
    const parent = wrapper.get('.agent-group-head').getComponent(SessionLink)
    expect(parent.props()).toMatchObject({ client: 'claude', live: true, session: SESSION })
    expect(parent.props('agent')).toBeUndefined()
    expect(wrapper.get('.agent').getComponent(SessionLink).props()).toMatchObject({
      agent: agent.agent_id,
      client: 'claude',
      session: SESSION,
    })
  })
})
