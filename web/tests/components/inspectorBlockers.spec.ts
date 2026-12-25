/**
 * The card says an item is waiting only on work that is still open.
 *
 * A link carries the other end's state. A blocker that has finished stopped
 * blocking, and a card that still named it told the reader a workable item
 * could not be taken while its own tile said it could.
 *
 * What a watch brought stands there too, beside the reason the task is or was blocked.
 */

import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import InspectorFacts from '@/widgets/work-item-inspector/components/InspectorFacts.vue'

import type { WorkItem } from '@/shared/api/planningModel.ts'
import { validatePlanningWorkItemPayload } from '@/shared/api/platformPlanningPayload.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'
import SessionLink from '@/shared/ui/SessionLink.vue'

import answered from '../fixtures/server/card-answered.json'
import cameBack from '../fixtures/server/card-came-back.json'
import leftWaiting from '../fixtures/server/card-left-waiting.json'
import cardWatched from '../fixtures/server/card-watched.json'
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

const lineOf = (wrapper: ReturnType<typeof facts>, id: string) =>
  wrapper.findAll(`[data-hindrance="${id}"]`).map((line) => line.text())
const stateOf = (wrapper: ReturnType<typeof facts>) => wrapper.get('[data-fact="state"]').text()
const waiting = (waits: NonNullable<WorkItem['work']>['waits'], commits?: number) => ({
  state: ACTIVE,
  work: { working: false, waits, ...(commits ? { commits } : {}) },
})

describe('whether anybody works on a task, at the top of its card', () => {
  it('names the state of one worked on, and of one an older server says nothing of', () => {
    for (const work of [{ working: true, waits: null }, undefined]) {
      const wrapper = facts(item({ state: ACTIVE, work }))
      expect(stateOf(wrapper)).toContain('Development')
      expect(lineOf(wrapper, 'waits')).toEqual([])
    }
  })

  it('says of one that waits that it waits and for what, as its tile does', () => {
    const wrapper = facts(item(waiting('unmerged', 3)), { locale: 'ru' })
    expect(stateOf(wrapper)).toContain('Ждёт')
    expect(stateOf(wrapper)).not.toContain('Development')
    expect(lineOf(wrapper, 'waits')).toEqual(['3 коммита не в основной ветке'])
  })

  it('names what blocks it once: in the list of blockers where there is one', () => {
    const listed = item({ ...waiting('blocked'), links: [blocker('MAIN-12', OPEN)] })
    expect(lineOf(facts(listed), 'waits')).toEqual([])
    expect(lineOf(facts(listed), 'link')).toHaveLength(1)
    const unlisted = item({ ...waiting('blocked'), links: [], waits_for: ['MAIN-12'] })
    expect(lineOf(facts(unlisted), 'waits')).toEqual(['Waiting on MAIN-12'])
  })
})

const left = (branches: string[][], total = branches.length): Partial<WorkItem> => ({
  claim_ref: '',
  claim_state: null,
  unmerged_work: {
    holder: 'claude (session 00000000-0000-4000-8000-000000000021)',
    commits: branches.map((names, at) => ({
      repository: 'example-project',
      hash: String(at + 1).repeat(40),
      subject: 'feat: draft',
      main: 'main',
      branches: names,
      branches_total: names.length,
    })),
    commits_total: total,
  },
})

describe('the commits an earlier holder left off the main branch', () => {
  it.each([
    [
      [['draft'], ['draft']],
      2,
      '2 коммита не в основной ветке · ветка draft · прежний исполнитель: claude',
    ],
    [[['a', 'b']], 24, '24 коммита не в основной ветке · ветки a, b · прежний исполнитель: claude'],
    [
      [['a', 'b', 'c']],
      1,
      '1 коммит не в основной ветке · ветки a, b и другие · прежний исполнитель: claude',
    ],
    [[[]], 1, '1 коммит не в основной ветке · прежний исполнитель: claude'],
  ])('says how many, on which branches %j and who held it', (branches, total, said) => {
    const wrapper = facts(item(left(branches, total)), { locale: 'ru' })
    expect(lineOf(wrapper, 'unmerged')).toEqual([said])
  })

  it('names nobody where nobody held it', () => {
    const { unmerged_work: work } = left([['draft']])
    const wrapper = facts(item({ unmerged_work: work && { ...work, holder: null } }))
    expect(lineOf(wrapper, 'unmerged')).toEqual(['1 commit not on the main branch · branch draft'])
  })
})

/** Each line under the state: what it is and its words. */
const lines = (wrapper: ReturnType<typeof facts>) =>
  wrapper
    .findAll('[data-hindrance]')
    .map((line) => [line.attributes('data-hindrance'), line.text().replaceAll(/\s+/gu, ' ')])
/** The card a server's answer holds. */
const read = (value: unknown) => {
  const { state } = validatePlanningWorkItemPayload(value)
  if (state.status !== 'ready') throw new Error('the card read is not ready')
  return state.payload.work_item
}

describe('what a watch brought while nobody took the task', () => {
  it('stands beside why the task was blocked before that', () => {
    const card = read(cameBack)
    expect(lines(facts(card, { locale: 'ru' }))).toEqual([
      ['outcome', 'Условие наступило: пришёл сигнал key-came'],
      ['before', 'До этого была заблокирована: The licence key is late.'],
    ])
    expect(lines(facts({ ...card, wait_outcomes: undefined, blocked_before: undefined }))).toEqual(
      [],
    )
  })

  it('says that the owner answered, on a task whose question held it blocked', () => {
    expect(lines(facts(read(answered), { locale: 'ru' }))).toEqual([
      ['outcome', 'Условие наступило: вы ответили на вопрос'],
      ['before', 'До этого была заблокирована: No licence.'],
    ])
  })

  it('names the condition a ready task was left to wait for', () => {
    expect(lines(facts(read(leftWaiting), { locale: 'ru' }))).toEqual([
      ['waits', 'Ждёт условия: по сигналу key-came'],
    ])
  })

  it('stands beside the reason of a task blocked still', () => {
    const { wait_outcomes } = read(cameBack)
    const blocked = item({ state: BLOCKED, blocked_reason: 'Await the key', wait_outcomes })
    expect(lines(facts(blocked)).map(([line]) => line)).toEqual(['manual', 'outcome'])
  })

  it('says of a condition that will not come why, and never that it came', () => {
    const [outcome] = read(cameBack).wait_outcomes ?? []
    if (!outcome) throw new Error('the fixture has no outcome')
    const values = { reference: 'MAIN-7', closed: 'cancelled', state: 'completed' }
    const ended = {
      ...outcome,
      state: 'expired' as const,
      outcome_message: { key: 'closed' as const, values },
    }
    const wrapper = facts(item({ wait_outcomes: [outcome, ended] }))
    expect(lines(wrapper)).toEqual([
      ['outcome', 'The condition came: the signal key-came came'],
      ['outcome', 'The wait ended: MAIN-7 closed as Cancelled; Done will not come'],
    ])
    const signs = wrapper.findAll('[data-hindrance="outcome"] svg').map((sign) => sign.html())
    expect(signs).toHaveLength(2)
    expect(signs[0]).not.toBe(signs[1])
  })

  it('says a note of a process as it was written, behind the sign after the outcome', async () => {
    const [outcome] = read(cardWatched).wait_outcomes ?? []
    const note = 'see `out/` and MAIN-7'
    const wrapper = facts(item({ wait_outcomes: outcome && [{ ...outcome, note }] }))
    expect(lines(wrapper)).toEqual([['outcome', 'The condition came: the signal built came']])
    await wrapper.get('[data-hindrance="outcome"] .info-tip-trigger').trigger('click')
    const said = document.querySelector('[data-hindrance-note]')
    expect(said?.textContent).toBe(note)
    expect(said?.childElementCount).toBe(0)
    expect(document.querySelector('.info-tip-panel')?.textContent).toContain('untrusted')
    wrapper.unmount()
  })
})

describe('responsibility and impediments at the top of a card', () => {
  it('shows the reason, followed by the task owner, ahead of the other facts', async () => {
    const record = item({
      state: BLOCKED,
      claim_ref: 'reader',
      blocked_reason: 'Await export access: dataset B',
    })
    const wrapper = facts(record)
    expect(
      wrapper
        .findAll('.card-row-label')
        .slice(0, 3)
        .map((label) => label.text()),
    ).toEqual(['State', 'Held by', 'Priority'])
    const notice = wrapper.get('[data-hindrance="manual"]')
    expect(notice.text()).toContain('Blocking reason Await export access: dataset B')
    expect(wrapper.get('[data-fact="holder"]').text()).toContain('reader')

    await wrapper.setProps({ item: { ...record, blocked_reason: undefined } })
    expect(wrapper.get('[data-hindrance="manual"]').text()).toBe('Blocked with no reason recorded')

    await wrapper.setProps({ item: { ...record, blocked_reason: undefined, state: ACTIVE } })
    expect(wrapper.find('[data-hindrance="manual"]').exists()).toBe(false)
  })

  it('says the reason beside an inherited wait, which suppresses a claim', () => {
    const wrapper = facts(
      item({
        state: BLOCKED,
        blocked_reason: 'Await credentials',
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
