/**
 * The card says an item is waiting only on work that is still open.
 *
 * A link carries the other end's state. A blocker that has finished stopped
 * blocking, and a card that still named it told the reader a workable item
 * could not be taken while its own tile said it could.
 */

import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import InspectorFacts from '@/widgets/work-item-inspector/components/InspectorFacts.vue'

import type { WorkItem } from '@/shared/api/planningModel.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'
import SessionLink from '@/shared/ui/SessionLink.vue'

import { workItemFixture } from '../fixtures/workItem.ts'

type Link = WorkItem['links'][number]

function blocker(reference: string, end: Partial<Link>): Link {
  return {
    kind: 'blocks',
    direction: 'incoming',
    work_item_id: `00000000-0000-4000-8000-0000000000${reference.slice(-2)}`,
    reference,
    title: `Work of ${reference}`,
    ...end,
  }
}

const OPEN = {
  state_name: 'Development',
  state_category: 'active',
  is_terminal: false,
  state_unavailable: null,
} as const
const DONE = {
  state_name: 'Done',
  state_category: 'completed',
  is_terminal: true,
  state_unavailable: null,
} as const
const UNREADABLE = {
  state_name: null,
  state_category: null,
  is_terminal: null,
  state_unavailable: 'state_missing',
} as const

function item(overrides: Partial<WorkItem> = {}) {
  return { ...workItemFixture('Waiting work', 1), ...overrides }
}

function facts(record: WorkItem, { locale = 'en', writable = false } = {}) {
  return mount(InspectorFacts, {
    props: { busy: false, item: record, workflow: null, writable },
    global: {
      plugins: [createAppI18n(locale === 'ru' ? 'ru' : 'en')],
      stubs: { SessionLink: true },
    },
  })
}

describe('the blockers a card names', () => {
  it('names an open blocker and one whose state is unknown, never a finished one', () => {
    const wrapper = facts(
      item({
        links: [
          blocker('MAIN-11', DONE),
          blocker('MAIN-12', OPEN),
          blocker('MAIN-13', UNREADABLE),
          // A server that predates the link's state says nothing about it.
          blocker('MAIN-14', {}),
          // What this item blocks is not what it waits on.
          { ...blocker('MAIN-15', OPEN), direction: 'outgoing' },
        ],
      }),
    )
    const blockers = wrapper.findAll('[data-hindrance="link"]')
    expect(blockers).toHaveLength(3)
    const text = blockers.map((one) => one.text()).join(' ')
    expect(text).not.toContain('MAIN-11')
    expect(text).toContain('MAIN-12')
    expect(text).toContain('MAIN-13')
    expect(text).toContain('MAIN-14')
    expect(text).not.toContain('MAIN-15')
  })

  it('has no blocked section when every blocker has finished', () => {
    const wrapper = facts(item({ links: [blocker('MAIN-11', DONE), blocker('MAIN-12', DONE)] }))
    expect(wrapper.find('[data-hindrance="link"]').exists()).toBe(false)
  })
})

const inherited = (record: WorkItem) =>
  facts(record, { locale: 'ru' })
    .findAll('[data-hindrance="ancestor"]')
    .map((line) => line.text())

describe('work under a goal that waits for the person’s word to start', () => {
  const ON_WORD = 'Родительская цель или этап ждёт вашего слова, и агенты не возьмут эту работу.'

  it('says so, beside a wait of that goal on other work', () => {
    expect(inherited(item({ withheld: ['ancestor_start_on_word'], workable: false }))).toEqual([
      ON_WORD,
    ])
    const both = item({ withheld: ['ancestor_start_on_word', 'ancestor_waits'], workable: false })
    expect(inherited(both)).toEqual([
      'Родительская цель или этап ждёт завершения другой работы.',
      ON_WORD,
    ])
  })

  it('says so on a stage of that goal, which nobody takes itself', () => {
    const stage = item({
      kind: 'stage',
      state: null,
      container_state: 'not_started',
      withheld: ['goal_or_stage', 'ancestor_start_on_word'],
      workable: false,
    })
    expect(inherited(stage)).toEqual([ON_WORD])
  })

  it('says nothing of it while someone holds the work already', () => {
    const held = item({ withheld: ['held', 'ancestor_start_on_word'], workable: false })
    expect(inherited(held)).toEqual([])
  })
})

const ACTIVE = {
  state_id: '00000000-0000-4000-8000-000000000022',
  key: 'dev',
  name: 'Development',
  category: 'active' as const,
  is_terminal: false,
}
const BLOCKED = { ...ACTIVE, key: 'paused', category: 'blocked' as const }
const event = (detail: string, action: WorkItem['events'][number]['action'] = 'transitioned') => ({
  action,
  detail,
  author: 'user',
  at: '2026-03-04T10:00:00Z',
  identity: { state: 'unconfirmed' as const, source: null, session_id: '', agent_id: '' },
})

describe('responsibility and impediments at the top of a card', () => {
  it('shows only the current reason, followed by the task owner, ahead of the other facts', async () => {
    const record = item({
      state: BLOCKED,
      claim_ref: 'reader',
      events: [
        event('paused: Need an old approval'),
        event('dev'),
        event('paused: Await export access: dataset B'),
        event('', 'claimed'),
      ],
    })
    const wrapper = facts(record)
    expect(
      wrapper
        .findAll('.card-row-label')
        .slice(0, 3)
        .map((label) => label.text()),
    ).toEqual(['State', 'Task owner', 'Priority'])
    const notice = wrapper.get('[data-hindrance="manual"]')
    expect(notice.text()).toContain('Blocking reason Await export access: dataset B')
    expect(notice.text()).not.toContain('Need an old approval')
    expect(wrapper.get('[data-fact="holder"]').text()).toContain('reader')

    await wrapper.setProps({
      item: { ...record, events: [...record.events, event('paused')] },
    })
    expect(wrapper.get('[data-hindrance="manual"]').text()).toContain('Reason unavailable')
    expect(wrapper.text()).not.toContain('Await export access')

    await wrapper.setProps({ item: { ...record, state: ACTIVE } })
    expect(wrapper.find('[data-hindrance="manual"]').exists()).toBe(false)
  })

  it('keeps a copied task’s recorded blocking reason and suppresses a claim on an inherited wait', () => {
    const wrapper = facts(
      item({
        state: BLOCKED,
        events: [event('paused: Await credentials', 'created')],
        withheld: ['ancestor_waits'],
      }),
      { locale: 'ru', writable: true },
    )
    const notice = wrapper.get('[data-hindrance="manual"]')
    expect(notice.text()).toContain('Причина блокировки')
    expect(notice.text()).toContain('Await credentials')
    expect(wrapper.get('[data-hindrance="ancestor"]').text()).toContain(
      'Родительская цель или этап',
    )
    expect(wrapper.find('.write-actions').exists()).toBe(false)
  })

  it('names the holder by the session and the subagent its claim proved', () => {
    const session = '11111111-2222-4333-8444-555555555555'
    const agent = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
    const raw = `codex agent ${agent} (session ${session})`
    const wrapper = facts(
      item({
        claim_ref: raw,
        claim_state: 'live',
        claim: {
          holder: raw,
          state: 'live',
          session_id: session,
          agent_id: agent,
          source: null,
          acquired_at: null,
          last_seen: null,
          expires_at: null,
          executor: {
            session,
            agent,
            opened_in: 'app',
            opened_host: 'codex-app',
            family: 'codex',
            state: 'live',
          },
        },
      }),
    )
    expect(wrapper.getComponent(SessionLink).props()).toMatchObject({
      agent,
      client: 'codex',
      // What it goes by until its conversation is known.
      fallback: `codex agent ${agent}`,
      live: true,
      session,
    })
  })

  it.each(['goal', 'stage'] as const)(
    'shows who contributes to a %s without offering a direct claim',
    (kind) => {
      const wrapper = facts(
        item({
          kind,
          state: null,
          container_state: 'in_progress',
          participants: [
            {
              label: 'release coordinator',
              client: 'codex',
              session: '11111111-2222-4333-8444-555555555555',
              holds: ['QA-37'],
              follows: false,
              last_seen: '2026-03-04T10:00:00Z',
            },
          ],
        }),
      )
      const participants = wrapper.get('[data-fact="participants"]')
      expect(participants.text()).toContain('Participants: 1')
      expect(participants.getComponent(SessionLink).props()).toMatchObject({
        client: 'codex',
        fallback: 'release coordinator',
        session: '11111111-2222-4333-8444-555555555555',
      })
      expect(wrapper.find('[data-fact="holder"]').exists()).toBe(false)
      expect(wrapper.find('.write-actions').exists()).toBe(false)
    },
  )
})
