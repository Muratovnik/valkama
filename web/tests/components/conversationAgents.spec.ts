import { createPinia } from 'pinia'

import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import ConversationAgents from '@/features/session-open/ConversationAgents.vue'
import { transcriptBranches } from '@/features/session-open/transcriptBranches.ts'

import { createAppI18n } from '@/shared/i18n/index.ts'

const NOW = '2026-02-01T12:00:00Z'
const parent = { client: 'codex', session_id: 'parent' }
const agent = (id: string, label: string, at: string, fields: object = {}) => ({
  target: { ...parent, agent_id: id },
  label,
  last_activity_at: `2026-02-01T${at}:00Z`,
  ended_at: null,
  ...fields,
})
const ended = (id: string, label: string, at: string) =>
  agent(id, label, at, { ended_at: `2026-02-01T${at}:00Z` })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(NOW) })
})
afterEach(() => {
  vi.useRealTimers()
})

function list(branches: ReturnType<typeof transcriptBranches>) {
  const wrapper = mount(ConversationAgents, {
    props: { active: false, branches },
    global: { plugins: [createPinia(), createAppI18n('en')] },
  })
  const shelves = () =>
    wrapper.findAll('section').map((shelf) => ({
      title: shelf.get('h4').text(),
      rows: shelf.findAll('button').map((row) => row.get('.agent-name').text()),
    }))
  return { wrapper, shelves }
}

it('puts the agents at work first and the finished ones under them, the latest first', () => {
  const children = [
    ended('one', 'Early check', '08:00'),
    agent('two', 'Older work', '11:00'),
    ended('three', 'Late check', '10:00'),
    agent('four', 'Newer work', '11:30'),
  ]
  const { wrapper, shelves } = list(transcriptBranches(children, [], true))
  try {
    expect(shelves()).toEqual([
      { title: 'Running · 2', rows: ['Newer work', 'Older work'] },
      { title: 'Finished · 2', rows: ['Late check', 'Early check'] },
    ])
    expect(wrapper.findAll('time').map((age) => age.text().replaceAll('\u{A0}', ' '))).toEqual([
      '30 min ago',
      '1 h ago',
      '2 h ago',
      '4 h ago',
    ])
  } finally {
    wrapper.unmount()
  }
})

it('counts no agent as working once the conversation that launched it is over', () => {
  const { wrapper, shelves } = list(
    transcriptBranches([agent('one', 'Left open', '11:00')], [], false),
  )
  expect(shelves()).toEqual([{ title: 'Finished · 1', rows: ['Left open'] }])
  wrapper.unmount()
})

it('counts no agent as working that gave no sign for hours: one cut off leaves no end', () => {
  const children = [agent('one', 'Cut off', '09:30'), agent('two', 'At work', '10:30')]
  const { wrapper, shelves } = list(transcriptBranches(children, [], true))
  expect(shelves()).toEqual([
    { title: 'Running · 1', rows: ['At work'] },
    { title: 'Finished · 1', rows: ['Cut off'] },
  ])
  wrapper.unmount()
})

it('sets an agent another one launched under it', () => {
  const nested = agent('inner', 'Inner', '11:50')
  const inner = { ...nested, target: { ...nested.target, session_id: 'outer', via: 'parent' } }
  const children = [ended('other', 'Other', '11:40'), ended('outer', 'Outer', '09:00'), inner]
  const { wrapper, shelves } = list(transcriptBranches(children, [], false))
  try {
    expect(shelves().map(({ rows }) => rows)).toEqual([['Other', 'Outer', 'Inner']])
    const depths = wrapper
      .findAll('li')
      .map(({ element }) => (element as HTMLElement).style.getPropertyValue('--agent-depth'))
    expect(depths).toEqual(['0', '0', '1'])
  } finally {
    wrapper.unmount()
  }
})

it('distinguishes agents with one name and opens each by its exact route', async () => {
  const first = { ...parent, agent_id: 'same-prefix-12-one', via: 'root' }
  const second = { ...first, agent_id: 'same-prefix-12-two' }
  const entries = [first, second].map((child, id) => ({
    id: String(id),
    kind: 'subagent' as const,
    name: 'Review',
    child,
  }))
  const { wrapper } = list(transcriptBranches([], entries, true))
  try {
    const buttons = wrapper.findAll('button')
    expect(buttons).toHaveLength(2)
    await buttons[1].trigger('click')
    expect(wrapper.emitted('child')).toEqual([[second, buttons[1].element]])
  } finally {
    wrapper.unmount()
  }
})

it('says that a conversation launched no agents', () => {
  const { wrapper } = list(new Map())
  expect(wrapper.text()).toBe('This conversation launched no agents.')
  wrapper.unmount()
})

it('uses the latest valid mention of an unrecorded child without overriding session data', () => {
  const target = { client: 'codex', session_id: 'parent', agent_id: 'worker' }
  const last = '2026-02-01T04:05:00Z'
  const entries = ['2026-02-01T03:00:00Z', last, 'invalid', '2026-02-01T04:00:00Z'].map(
    (at, id) => ({ id: String(id), kind: 'subagent' as const, child: target, at }),
  )
  const recorded = { target, label: 'Review', last_activity_at: null, ended_at: last }
  const of = (children: (typeof recorded)[]) => [
    ...transcriptBranches(children, entries, true).values(),
  ]
  expect(of([])).toMatchObject([{ last_activity_at: last, running: false }])
  expect(of([recorded])).toMatchObject([{ ...recorded, running: false }])
})

it('holds each child once however often the journal names it', () => {
  const entries = Array.from({ length: 87 }, (_, i) => ({
    id: String(i),
    name: 'Review',
    kind: 'subagent' as const,
    child: { client: 'claude', session_id: 'parent', agent_id: `child-${i}` },
  }))
  const found = transcriptBranches([], [...entries, { ...entries[0], id: 'again' }], true)
  expect(found.size).toBe(87)
})
