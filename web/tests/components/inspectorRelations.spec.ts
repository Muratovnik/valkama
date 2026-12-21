/**
 * The card's relations name each other end's state, so a finished blocker reads
 * as finished and an open one as open. A link whose state the server could not
 * say prints no state rather than a guess. A group of more than five links opens
 * folded to a heading that counts them by state; a shorter one opens.
 */

import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import InspectorRelations from '@/widgets/work-item-inspector/components/InspectorRelations.vue'

import type { WorkItemChain } from '@/shared/api/planningChainApi.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'

import { emptyChain, largeGoalChain } from '../fixtures/chain.ts'
import { workItemFixture } from '../fixtures/workItem.ts'

type Link = WorkItem['links'][number]

function link(reference: string, end: Partial<Link>): Link {
  return {
    kind: 'blocks',
    direction: 'incoming',
    work_item_id: `00000000-0000-4000-8000-0000000000${reference.slice(-2)}`,
    reference,
    title: `Work of ${reference}`,
    state_name: 'Backlog',
    state_category: 'triage',
    is_terminal: false,
    state_unavailable: null,
    ...end,
  }
}

function mountRelations(links: Link[], opened?: Record<string, boolean>, chain?: WorkItemChain) {
  const item = { ...workItemFixture('Relations', 1), links }
  return mount(InspectorRelations, {
    props: {
      item,
      chain,
      reread: () => Promise.resolve(),
      writable: false,
      ...(opened ? { opened } : {}),
    },
    global: {
      plugins: [createAppI18n('en')],
      stubs: { RelatedWorkPicker: true },
    },
  })
}

function row(wrapper: ReturnType<typeof mountRelations>, reference: string) {
  const found = wrapper
    .findAll('.link-row')
    .find((candidate) => candidate.text().includes(reference))
  if (!found) throw new Error(`no relation row for ${reference}`)
  return found
}

describe('relation rows', () => {
  it('distinguishes links from distinct work when two groups point at one card', async () => {
    const wrapper = mountRelations([
      link('MAIN-12', {}),
      link('MAIN-12', { kind: 'relates-to' }),
      link('MAIN-13', {}),
      link('MAIN-12', { direction: 'outgoing' }),
    ])
    expect(wrapper.get('.relation-section h3').text()).toContain('Items 2 · Links 4')
    expect(wrapper.findAll('.link-row')).toHaveLength(4)
    await wrapper.setProps({ writable: true })
    expect(
      wrapper.findAll('.link-remove').map((button) => button.attributes('aria-label')),
    ).toEqual(
      expect.arrayContaining([
        'Remove link to MAIN-12 · Required by',
        'Remove link to MAIN-12 · Depends on',
        'Remove link to MAIN-12 · Relates to',
      ]),
    )
  })

  it('shows a finished blocker as finished, by the other end’s state', () => {
    const wrapper = mountRelations([
      link('MAIN-12', { state_name: 'Done', state_category: 'completed', is_terminal: true }),
    ])
    const state = row(wrapper, 'MAIN-12').find('.semantic-state')
    expect(state.exists()).toBe(true)
    expect(state.attributes('data-state')).toBe('completed')
    expect(state.text()).toBe('Done')
  })

  it('names an open end by its own state, not as finished', () => {
    const wrapper = mountRelations([
      link('MAIN-13', { state_name: 'Dev', state_category: 'active', is_terminal: false }),
    ])
    const state = row(wrapper, 'MAIN-13').find('.semantic-state')
    expect(state.attributes('data-state')).toBe('active')
    expect(state.text()).toBe('In progress')
  })

  it('prints no state for an end whose state the server could not say', () => {
    const wrapper = mountRelations([
      link('MAIN-14', {
        state_name: null,
        state_category: null,
        is_terminal: null,
        state_unavailable: 'state_missing',
      }),
    ])
    expect(row(wrapper, 'MAIN-14').find('.semantic-state').exists()).toBe(false)
    expect(row(wrapper, 'MAIN-14').text()).toContain('Work of MAIN-14')
  })
})

describe('relationship map', () => {
  it('starts a large tree folded and respects an explicit choice on return', async () => {
    const links = Array.from({ length: 20 }, (_, i) => link(`MAIN-${30 + i}`, {}))
    const wrapper = mountRelations(links)
    const heading = wrapper.get('h3 button')
    expect(heading.text()).toBe('Relationship map · 20')
    expect(heading.attributes('aria-expanded')).toBe('false')
    expect(wrapper.find('.map-roots').exists()).toBe(false)
    await heading.trigger('click')
    const updates = wrapper.emitted<[Record<string, boolean>]>('update:opened') ?? []
    expect(updates[0][0]).toMatchObject({ map: true })
    const restored = mountRelations(links, updates[0][0])
    expect(restored.get('.map-roots').findAll('[data-open-reference]')).toHaveLength(6)
  })

  it('connects the goal, its branch and an external blocker without unrolling a cycle', async () => {
    const [stage, child, found] = largeGoalChain().members
    stage.parent_reference = 'QA-320'
    child.parent_reference = stage.reference
    found.parent_reference = null
    const remote = link('WEST-18', {})
    const chain = {
      ...emptyChain(),
      total: 3,
      closed: 3,
      members: [child, stage, found],
      edges: [
        { from: found.work_item_id, to: child.work_item_id, kind: 'discovered-from' },
        { from: child.work_item_id, to: found.work_item_id, kind: 'blocks' },
        { from: remote.work_item_id, to: child.work_item_id, kind: 'blocks', reference: 'WEST-18' },
        { from: remote.work_item_id, to: child.work_item_id, kind: 'blocks', reference: 'WEST-18' },
      ],
    } satisfies WorkItemChain
    const wrapper = mountRelations(
      [
        link('EAST-18', {
          kind: 'relates-to',
          work_item_id: '00000000-0000-4000-8000-000000000918',
        }),
      ],
      {},
      chain,
    )
    const map = wrapper.get('ul[aria-label="Relationship map"]')
    const branch = map.get('ul[aria-label="QA-320 · Contains"]')
    const contents = branch.get('ul[aria-label="MAIN-1000 · Contains"]')
    const discoveries = contents.get('ul[aria-label="MAIN-1001 · Led to"]')
    expect(discoveries.get('ul[aria-label="MAIN-1002 · Depends on"]').text()).toContain('MAIN-1001')
    expect(branch.findAll('[data-open-reference="MAIN-1000"]')).toHaveLength(1)
    const blocked = contents.get('ul[aria-label="MAIN-1001 · Depends on"]')
    expect(blocked.findAll('[data-open-reference="WEST-18"]')).toHaveLength(1)
    expect(map.get('ul[aria-label="QA-320 · Relates to"]').text()).toContain('EAST-18')
    expect(map.text()).toContain('Chain item 1001')
    await blocked.get('[data-open-reference="WEST-18"]').trigger('click')
    expect(wrapper.emitted('open')).toEqual([['WEST-18']])
  })

  it('keeps long branches visible and restores the expanded branch with every distinct endpoint', async () => {
    const links = Array.from({ length: 9 }, (_, i) => link(`MAIN-${30 + i}`, {}))
    const wrapper = mountRelations(links)
    expect(wrapper.get('h3 button').text()).toBe('Relationship map · 9')
    const branch = () => wrapper.get('ul[aria-label="QA-320 · Depends on"]')
    expect(branch().findAll('[data-open-reference]')).toHaveLength(6)
    const more = wrapper.get('button[aria-expanded="false"]')
    expect(more.text()).toBe('Show all · 9')
    await more.trigger('click')
    const updates = wrapper.emitted<[Record<string, boolean>]>('update:opened') ?? []
    expect(updates).toHaveLength(1)
    await wrapper.setProps({ opened: updates[0][0] })
    expect(branch().findAll('[data-open-reference]')).toHaveLength(9)
    await branch().get('[data-open-reference="MAIN-38"]').trigger('click')
    expect(wrapper.emitted('open')).toEqual([['MAIN-38']])
  })
})

/** A group's toggle, by the words its heading starts with. */
function toggle(wrapper: ReturnType<typeof mountRelations>, label: string) {
  const found = wrapper.findAll('h4 button').find((button) => button.text().startsWith(label))
  if (!found) throw new Error(`no group ${label}`)
  return found
}

describe('relation groups', () => {
  const DONE = { state_name: 'Done', state_category: 'completed', is_terminal: true } as const
  /** Six blockers, four of them finished, and two related items. */
  const links = () => [
    ...['MAIN-21', 'MAIN-22', 'MAIN-23', 'MAIN-24'].map((reference) => link(reference, DONE)),
    link('MAIN-25', {}),
    link('MAIN-26', {}),
    link('MAIN-31', { kind: 'relates-to', direction: 'outgoing' }),
    link('MAIN-32', { kind: 'relates-to', direction: 'outgoing' }),
  ]

  it('only calls a dependency blocking when the open card waits for it', async () => {
    const wrapper = mountRelations(links().slice(0, 5))
    await wrapper.setProps({
      item: { ...wrapper.props('item'), open: true, waits_for: ['MAIN-25'] },
    })
    expect(toggle(wrapper, 'Depends on').text()).toBe('Depends on 5')
    expect(wrapper.findAll('.link-state').map((state) => state.text())).toEqual([
      'Done',
      'Done',
      'Done',
      'Done',
      'Blocking · Backlog',
    ])
  })

  it('folds a group past five links to its count by state, and opens a shorter one', async () => {
    const wrapper = mountRelations(links())
    const blockers = toggle(wrapper, 'Depends on')
    expect(blockers.attributes('aria-expanded')).toBe('false')
    expect(blockers.text()).toBe('Depends on 6 · 4 done · 2 backlog')
    const related = toggle(wrapper, 'Relates to')
    expect(related.attributes('aria-expanded')).toBe('true')
    expect(related.text()).toBe('Relates to 2')

    await blockers.trigger('click')
    expect(blockers.attributes('aria-expanded')).toBe('true')
    // Open, the rows say their states, and the heading says only how many there are.
    expect(blockers.text()).toBe('Depends on 6')
    expect(wrapper.emitted('update:opened')).toEqual([[{ 'blocks-incoming': true }]])
  })

  it('stands each group as the host says the reader left it', () => {
    const wrapper = mountRelations(links(), { 'blocks-incoming': true, 'relates-to': false })
    expect(toggle(wrapper, 'Depends on').attributes('aria-expanded')).toBe('true')
    expect(toggle(wrapper, 'Relates to').attributes('aria-expanded')).toBe('false')
  })
})
