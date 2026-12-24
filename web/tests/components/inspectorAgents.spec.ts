/**
 * What the card says about the agents on an item, and what it refuses to say.
 *
 * The record cannot prove an agent is alive and does not know how much remains, so
 * these cases read the words a person reads, in both languages: no row says it is
 * working, «ended» needs a recorded end, and an ambiguous link says so.
 */
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'

import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import InspectorOverview from '@/widgets/work-item-inspector/components/InspectorOverview.vue'
import { agentsByParent } from '@/widgets/work-item-inspector/utils/agentFacts.ts'

import type { Executor } from '@/shared/api/executorModel.ts'
import type { WorkItemAgent } from '@/shared/api/planningModel.ts'
import { messages, pluralRules } from '@/shared/i18n/index.ts'
import SessionLink from '@/shared/ui/SessionLink.vue'

import { stateOf, workItemFixture } from '../fixtures/workItem.ts'
import { agent, mountAgents, row } from '../support/inspectorAgents.ts'

/** The card read again after a write. */
const reread = () => Promise.resolve()

const NOW = '2026-11-02T12:00:00Z'

describe('a row', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(NOW))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('says what it is for, when it started, its last sign and the span between', () => {
    const text = row(mountAgents([agent()]))
    expect(text).toContain('Check the export')
    expect(text).toContain('Started 11:00')
    expect(text).toContain('last signal 11:29, 31\u{A0}min\u{A0}ago')
    expect(text).toContain('Start to last signal: 29\u{A0}min including pauses')
    expect(text).toContain('Explore')
    // Its id is on its card, which its name brings up.
    expect(text).not.toContain('a4d2c8f1')
    expect(text).toContain('wrote to this item')
  })

  it('never says an agent is working, or how much is left', () => {
    for (const shape of [agent(), agent({ last_activity_at: agent().started_at })]) {
      const text = row(mountAgents([shape])).toLowerCase()
      for (const claim of ['working', 'running', 'alive', 'remaining', 'left', 'eta']) {
        expect(text).not.toContain(claim)
      }
    }
  })

  it('says ended only with a recorded end', () => {
    expect(row(mountAgents([agent()]))).not.toContain('ended')
    const text = row(
      mountAgents([
        agent({ last_activity_at: '2026-11-02T11:40:00Z', ended_at: '2026-11-02T11:40:00Z' }),
      ]),
    )
    expect(text).toContain('ended 11:40')
    expect(text).toContain('40\u{A0}min from the start, including pauses')
    expect(text).not.toContain('last signal')
  })

  it('names a past day once, and names both days when the run crosses midnight', () => {
    const started_at = '2026-11-01T11:00:00Z'
    const sameDay = '2026-11-01T11:40:00Z'
    for (const ended_at of [sameDay, null]) {
      const wrapper = mountAgents([agent({ started_at, ended_at, last_activity_at: sameDay })])
      const times = wrapper.findAll('.agent-times time')
      expect(times.map((time) => time.text())).toEqual(['Nov 01', '11:40'])
      expect(times[1]?.attributes('datetime')).toBe(sameDay)
    }
    const overnight = mountAgents([agent({ started_at, ended_at: '2026-11-02T11:40:00Z' })])
    expect(overnight.findAll('.agent-times time').map((time) => time.text())).toEqual([
      'Nov 01',
      'Nov 02',
    ])
  })

  it('distinguishes the last signal from a recorded end in Russian', () => {
    const active = row(mountAgents([agent()], 'ru'))
    expect(active).toContain('От запуска до последнего сигнала — 29\u{A0}мин с паузами')
    const ended = row(mountAgents([agent({ ended_at: '2026-11-02T11:40:00Z' })], 'ru'))
    expect(ended).toContain('завершён 11:40')
    expect(ended).toContain('С запуска прошло 40\u{A0}мин с учётом пауз')
    expect(ended).not.toContain('последнего сигнала')
  })

  it('keeps only known moments when the start is missing', () => {
    const missing = agent({ started_at: null })
    const last = row(mountAgents([missing]))
    expect(last).toContain('last signal 11:29, 31\u{A0}min\u{A0}ago')
    const finished = mountAgents([{ ...missing, ended_at: '2026-11-02T11:40:00Z' }])
    expect(finished.find('.agent-times').exists()).toBe(true)
    const end = row(finished)
    expect(end).toContain('ended 11:40')
    const unknown = mountAgents([{ ...missing, last_activity_at: null }])
    expect(unknown.find('.agent-times').exists()).toBe(false)
    for (const text of [last, end, row(unknown)]) {
      expect(text).not.toContain('Started')
      expect(text).not.toContain('including pauses')
      expect(text).not.toContain('no sign of it since')
    }
  })

  it('shows a recorded end before the start without inventing a duration', () => {
    const text = row(mountAgents([agent({ ended_at: '2026-11-02T10:59:00Z' })]))
    expect(text).toContain('ended 10:59')
    expect(text).not.toContain('including pauses')
  })

  it.each([null, '2026-11-02T11:00:00Z'])(
    'says there is no signal after the start with %s',
    (last_activity_at) => {
      const text = row(mountAgents([agent({ last_activity_at })]))
      expect(text).toContain('Started 11:00, 1\u{A0}h\u{A0}ago')
      expect(text).toContain('no sign of it since')
      expect(text).not.toContain('from the start')
      expect(text).not.toContain('including pauses')
    },
  )

  it.each([
    ['en', 'Export', 'Explore', ['Export', 'Type: Explore']],
    ['ru', '', 'Explore', ['Тип: Explore', 'Тип: Explore']],
    ['en', 'Explore', 'Explore', ['Type: Explore', 'Type: Explore']],
    ['en', 'Export', '', ['Export', '']],
    // With neither, the start of its id tells it from the next one.
    ['en', '', '', ['a4d2c8f1', '']],
  ] as const)('in %s names "%s" and type "%s" once', (locale, label, agent_type, [title, type]) => {
    const part = mountAgents([agent({ label, agent_type })], locale)
    const role = locale === 'ru' ? 'Субагент' : 'Subagent'
    expect(part.get('.agent-name').text()).toBe(role + title)
    expect(row(part).match(/(?:Type|Тип):(?: Explore)?/gu) ?? []).toEqual(type ? [type] : [])
    expect(row(part).match(/Explore/gu) ?? []).toEqual(type ? ['Explore'] : [])
  })

  it('names the step it holds', () => {
    const text = row(
      mountAgents([
        agent({ steps: [{ id: '00000000-0000-4000-8000-000000000001', text: 'Write the hook' }] }),
      ]),
    )
    expect(text).toContain('Holds condition: Write the hook')
  })

  it('a label is text and never markup', () => {
    const wrapper = mountAgents([agent({ label: '<img src=x onerror=alert(1)>' })])
    expect(wrapper.find('.agent img').exists()).toBe(false)
  })

  it('tells the exact link from the single-item claim, in both languages', () => {
    const cases: [Partial<WorkItemAgent>, string, string][] = [
      [{ link: 'exact' }, 'wrote to this item', 'писал в эту задачу'],
      [
        { link: 'claim', coordinator_items: 1 },
        "by the coordinator's claim",
        'по захвату координатора',
      ],
    ]
    for (const [shape, english, russian] of cases) {
      expect(row(mountAgents([agent(shape)], 'en'))).toContain(english)
      expect(row(mountAgents([agent(shape)], 'ru'))).toContain(russian)
    }
  })

  it('an unambiguous claim does not call itself ambiguous', () => {
    const text = row(mountAgents([agent({ link: 'claim', coordinator_items: 1 })]))
    expect(text).not.toContain('ambiguous')
  })

  it('shortens a day as the rest of the catalog does, in both languages', () => {
    const shape = agent({
      started_at: '2026-10-31T12:00:00Z',
      last_activity_at: '2026-11-01T12:00:00Z',
    })
    expect(row(mountAgents([shape], 'ru'))).toContain('1\u{A0}дн.\u{A0}назад')
    expect(row(mountAgents([shape], 'en'))).toContain('1\u{A0}d\u{A0}ago')
  })

  it('its age moves with the clock while the row has no end, and fetches nothing', async () => {
    const fetching = vi.spyOn(globalThis, 'fetch')
    const wrapper = mountAgents([agent()])
    expect(row(wrapper)).toContain('31\u{A0}min\u{A0}ago')
    vi.advanceTimersByTime(10 * 60_000)
    await nextTick()
    expect(row(wrapper)).toContain('41\u{A0}min\u{A0}ago')
    expect(fetching).not.toHaveBeenCalled()
    wrapper.unmount()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('a list of ended agents keeps no clock', () => {
    mountAgents([agent({ ended_at: '2026-11-02T11:40:00Z' })])
    expect(vi.getTimerCount()).toBe(0)
  })
})

type Agents = ReturnType<typeof mountAgents>
const linksIn = (wrapper: Agents, within: string) =>
  wrapper.findAll(within).map((part) => part.getComponent(SessionLink))
/** Who each row opens, and the parents the groups name, as drawn. */
const idsOf = (wrapper: Agents) =>
  linksIn(wrapper, '.agent').map((link) => link.props('agent') as string)
const parentsOf = (wrapper: Agents) =>
  linksIn(wrapper, '.agent-group-head').map((link) => link.props('session') as string)

describe('the whole list', () => {
  const many = Array.from({ length: 94 }, (_, index) =>
    agent({ agent_id: `agent-${String(index).padStart(3, '0')}` }),
  )

  it('shows every row at once, in the order given, with no toggle', () => {
    const wrapper = mountAgents(many)
    expect(idsOf(wrapper)).toEqual(many.map((row) => row.agent_id))
    expect(wrapper.findAll('button[aria-expanded]')).toHaveLength(0)
    expect(parentsOf(wrapper)).toEqual([many[0].session_id])
    expect(wrapper.text()).not.toContain('Show all')
  })

  it('has no heading of its own, which the tab already is', () => {
    const wrapper = mountAgents(many.slice(0, 2))
    // No heading by any element or role, and so no count beside one.
    expect(wrapper.findAll('h1, h2, h3, h4, h5, h6, [role="heading"]')).toHaveLength(0)
  })

  it('follows a live read, the newest row first', async () => {
    const wrapper = mountAgents(many.slice(0, 2))
    await wrapper.setProps({ agents: [agent({ agent_id: 'the-newest' }), ...many.slice(0, 2)] })
    expect(wrapper.findAll('.agent')).toHaveLength(3)
    expect(idsOf(wrapper)[0]).toBe('the-newest')
  })
})

function executorOf(session: string): Executor {
  return {
    session,
    agent: null,
    family: 'claude',
    state: 'live',
    opened_in: 'ide',
    opened_host: 'vscode',
  }
}
const NOBODY: Executor = {
  session: null,
  agent: null,
  family: '',
  state: 'none',
  opened_in: '',
  opened_host: '',
}

/** One row whose coordinator is ambiguous, with nothing its parent can be reached by. */
const orphan = () =>
  mountAgents([
    agent({
      agent_id: 'a',
      session_id: 'orphan',
      executor: NOBODY,
      link: 'claim',
      coordinator_items: 5,
    }),
  ])
const ofParent = (id: string, session: string, executor: Executor | undefined) =>
  agent({ agent_id: id, session_id: session, executor })
const names = (groups: ReturnType<typeof agentsByParent>) =>
  groups.map((group) => group.agents.map((row) => row.agent_id))

describe('rows of one parent', () => {
  it('stand under the parent of the newest row first, and in the order they came', () => {
    const groups = agentsByParent([
      ofParent('a', 'one', executorOf('one')),
      ofParent('b', 'two', executorOf('two')),
      ofParent('c', 'one', executorOf('one')),
    ])
    expect(names(groups)).toEqual([['a', 'c'], ['b']])
    expect(groups.map((group) => group.session)).toEqual(['one', 'two'])
    expect(groups[0].executor?.session).toBe('one')
  })

  it('take the session a press reaches, over the one the row was recorded under', () => {
    const groups = agentsByParent([
      ofParent('a', 'recorded', executorOf('reached')),
      ofParent('b', 'reached', executorOf('reached')),
    ])
    expect(names(groups)).toEqual([['a', 'b']])
    expect(groups[0].session).toBe('reached')
  })

  it('with nothing to open still stand together, under no way to it', () => {
    const groups = agentsByParent([
      ofParent('a', 'one', NOBODY),
      ofParent('b', 'one', undefined),
      ofParent('c', 'two', NOBODY),
    ])
    expect(names(groups)).toEqual([['a', 'b'], ['c']])
    expect(groups.map((group) => group.executor)).toEqual([null, null])
  })

  it('a row that can reach the parent gives the way to the rows that cannot', () => {
    const groups = agentsByParent([
      ofParent('a', 'one', NOBODY),
      ofParent('b', 'one', executorOf('one')),
    ])
    expect(names(groups)).toEqual([['a', 'b']])
    expect(groups[0].executor?.session).toBe('one')
  })

  it('names each parent by its conversation, once over the agents it started', () => {
    const wrapper = mountAgents([
      ofParent('a', 'one', executorOf('one')),
      ofParent('b', 'two', executorOf('two')),
      ofParent('c', 'one', executorOf('one')),
    ])
    expect(parentsOf(wrapper)).toEqual(['one', 'two'])
    expect(idsOf(wrapper)).toEqual(['a', 'c', 'b'])
  })
})

const claimed = (id: string, items: number, session = 'one') =>
  agent({
    agent_id: id,
    session_id: session,
    executor: executorOf(session),
    link: 'claim',
    coordinator_items: items,
  })
describe('the evidence for each participation', () => {
  it.each([false, true])(
    'shows each count beside the right agent in a mixed group (analytics %s)',
    async (analytics) => {
      const wrapper = mountAgents([
        agent({ agent_id: 'exact', executor: executorOf('one'), link: 'exact' }),
        claimed('single', 1),
        claimed('many', 13),
        claimed('more', 19),
        claimed('again', 19),
      ])
      await wrapper.setProps({ analytics })
      expect(row(wrapper, 0)).toContain('wrote to this item')
      expect(row(wrapper, 0)).not.toContain('ambiguous')
      expect(row(wrapper, 1)).toContain("by the coordinator's claim")
      expect(row(wrapper, 2)).toContain('ambiguous: the coordinator held 13 items')
      expect(row(wrapper, 3)).toContain('ambiguous: the coordinator held 19 items')
      expect(row(wrapper, 4)).toContain('ambiguous: the coordinator held 19 items')
      expect(wrapper.text().match(/ambiguous/gu)).toHaveLength(3)
    },
  )

  it('declines each Russian count separately, even across sessions', () => {
    const wrapper = mountAgents([claimed('a', 13), claimed('b', 22), claimed('c', 21, 'two')], 'ru')
    expect(row(wrapper, 0)).toContain('неоднозначно: координатор держал 13\u{A0}задач')
    expect(row(wrapper, 1)).toContain('неоднозначно: координатор держал 22\u{A0}задачи')
    expect(row(wrapper, 2)).toContain('неоднозначно: координатор держал 21\u{A0}задачу')
  })

  it('shows the count with no way to the parent too', () => {
    const wrapper = orphan()
    expect(parentsOf(wrapper)).toEqual(['orphan'])
    expect(row(wrapper)).toContain('ambiguous: the coordinator held 5 items')
  })
})
function overview(agents: WorkItemAgent[] | undefined, closed = false) {
  const i18n = createI18n({ legacy: false, locale: 'en', messages, pluralRules })
  const item = workItemFixture('Item', 1)
  const finished = {
    open: false,
    state: { ...stateOf(item), is_terminal: true },
    summary: { done: 'Shipped', next: '' },
  }
  return mount(InspectorOverview, {
    global: { plugins: [i18n], stubs: { InspectorChain: true } },
    props: { reread, item: { ...item, agents, ...(closed ? finished : {}) }, writable: false },
  })
}

describe('on Overview', () => {
  it.each([
    { case: 'an open item', closed: false },
    { case: 'a closed item', closed: true },
  ])('says nothing of them on $case', ({ closed }) => {
    const wrapper = overview([agent()], closed)
    expect(wrapper.find('.agents').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Check the export')
    expect(wrapper.text()).not.toContain('Agents')
  })
})
