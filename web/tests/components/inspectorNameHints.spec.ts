/**
 * A name's hint on the card's facts never says the name the line already shows. The holder's
 * says the lease behind the claim and the follower's nothing, and neither prints a session's id,
 * which is on the conversation's card alone.
 * The holder's hint was «codex» and the lease, the follower's its label as written.
 */
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import InspectorFacts from '@/widgets/work-item-inspector/components/InspectorFacts.vue'

import type { WorkItem } from '@/shared/api/planningModel.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'
import { tooltipOf } from '@/shared/ui/tooltipAnchors.ts'

import { workItemFixture } from '../fixtures/workItem.ts'

const SESSION = '019a3c2e-0001-7c11-9e0f-2f4b6d8a1c3e'

function facts(record: WorkItem) {
  return mount(InspectorFacts, {
    props: { item: record, workflow: null, busy: false, writable: true },
    global: {
      plugins: [createAppI18n('en')],
      stubs: { ChoiceSelect: true, VIcon: true },
    },
  })
}

function held(holder: string, followers: string[] = []): WorkItem {
  const base = workItemFixture('Held', 1)
  return {
    ...base,
    claim_ref: holder,
    claim_state: 'unconfirmed',
    claim: {
      holder,
      state: 'unconfirmed',
      session_id: null,
      agent_id: null,
      source: 'manual',
      acquired_at: '2026-08-01T10:00:00.000Z',
      last_seen: null,
      expires_at: null,
    },
    subscribers: followers.map((label) => ({
      session: '',
      client: '',
      agent: '',
      label,
      since: '2026-08-01T10:00:00Z',
    })),
  } as WorkItem
}

const LEASE = 'Claim: Unconfirmed — lapses after 3 days without an event on the item'

describe("a name's hint on the card's facts", () => {
  it("is the holder's lease, never its name", () => {
    const wrapper = facts(held('codex'))
    const hint = tooltipOf(wrapper.get('.card-holder-name').element)
    expect(wrapper.get('.card-holder-name').text()).toBe('codex')
    expect(hint).toMatchObject({ kind: 'detail', note: '', text: LEASE })
    wrapper.unmount()
  })

  it('is the lease alone where the holder signed with a session no claim confirms', () => {
    const wrapper = facts(held(`codex (session ${SESSION})`))
    const hint = tooltipOf(wrapper.get('.card-holder-name').element)
    expect(wrapper.get('.card-holder-name').text()).toBe('codex')
    expect(hint).toMatchObject({ note: '', text: LEASE })
    expect(wrapper.get('.card-holder').html()).not.toContain(SESSION)
    wrapper.unmount()
  })

  it('names no date or term for a live lease an open question to the owner holds', () => {
    const record = held('codex')
    const claim = { ...record.claim, state: 'live', session_id: SESSION, expires_at: null }
    const wrapper = facts({ ...record, claim_state: 'live', claim } as WorkItem)
    const hint = tooltipOf(wrapper.get('.card-holder-name').element)
    expect(hint).toMatchObject({ text: 'Claim: Live' })
    wrapper.unmount()
  })

  it('is nothing for a follower, whose name says all the line knows', () => {
    const wrapper = facts(held('codex', ['claude', `claude (session ${SESSION})`]))
    const followers = wrapper.findAll('.card-subscriber')
    expect(followers.map((one) => one.text())).toEqual(['claude,', 'claude'])
    expect(wrapper.get('.card-subscribers').findAll('[data-tooltip]')).toHaveLength(0)
    expect(wrapper.get('.card-subscribers').html()).not.toContain(SESSION)
    wrapper.unmount()
  })
})
