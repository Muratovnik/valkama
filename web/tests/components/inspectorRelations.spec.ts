/**
 * The card's relations name each other end's state, so a finished blocker reads
 * as finished and an open one as open. A link whose state the server could not
 * say prints no state rather than a guess. A group of more than five links opens
 * folded to a heading that counts them by state; a shorter one opens.
 */

import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import InspectorRelations from '@/widgets/work-item-inspector/components/InspectorRelations.vue'

import { linkWorkItems } from '@/shared/api/planningApi.ts'
import type { WorkItemChain } from '@/shared/api/planningChainApi.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'

import { emptyChain } from '../fixtures/chain.ts'
import { workItemFixture } from '../fixtures/workItem.ts'
import { noticesSaid } from '../support/noticesSaid.ts'

vi.mock('@/shared/api/planningApi.ts', { spy: true })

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

function mountRelations(
  links: Link[],
  opened?: Record<string, boolean>,
  chain?: WorkItemChain,
  provide = {},
) {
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
      provide,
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
    expect(wrapper.get('[data-section="links"] h3').text()).toContain('Items 2 · Links 4')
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

  it('takes a link away at one press and puts the same one back from the notice', async () => {
    const write = vi.mocked(linkWorkItems).mockResolvedValue()
    const { said, provide } = noticesSaid()
    const wrapper = mountRelations([link('MAIN-12', {})], undefined, undefined, provide)
    await wrapper.setProps({ writable: true })
    await wrapper.get('.link-remove').trigger('click')
    await flushPromises()
    const ends = {
      id: '00000000-0000-4000-8000-000000000012',
      other: wrapper.props('item').work_item_id,
      kind: 'blocks',
    }
    expect(write.mock.calls).toEqual([[{ ...ends, remove: true }]])
    expect(said.map(({ action }) => action?.label)).toEqual(['Undo'])
    // The notice stays when the card is closed, and so does the way back.
    wrapper.unmount()
    said[0]?.action?.run()
    await flushPromises()
    expect(write.mock.calls[1]).toEqual([ends])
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

const toGraph = (wrapper: ReturnType<typeof mountRelations>) =>
  wrapper.findAll('button').find((button) => button.text() === 'Show on graph')

describe('the way from the links to the graph', () => {
  const grown = { ...emptyChain(), total: 3 } as WorkItemChain

  it('stands over a task’s links while its work led somewhere, and hands over the chain', async () => {
    const wrapper = mountRelations([link('MAIN-12', {})], {}, grown)
    await toGraph(wrapper)?.trigger('click')
    expect(wrapper.emitted('graph')).toEqual([[grown]])
    const alone = mountRelations([link('MAIN-12', {})], {}, emptyChain() as WorkItemChain)
    expect(toGraph(alone)).toBeUndefined()
  })

  it('is left to the contents of a goal, which stand with it in the same tab', async () => {
    const wrapper = mountRelations([link('MAIN-12', {})], {}, grown)
    expect(toGraph(wrapper)).toBeDefined()
    await wrapper.setProps({ item: { ...wrapper.props('item'), kind: 'goal' } })
    expect(toGraph(wrapper)).toBeUndefined()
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
    // Every row is there at once, and each opens the work it names.
    expect(wrapper.findAll('.link-row')).toHaveLength(8)
    await wrapper.get('[data-open-reference="MAIN-26"]').trigger('click')
    expect(wrapper.emitted('open')).toEqual([['MAIN-26']])
  })

  it('stands each group as the host says the reader left it', () => {
    const wrapper = mountRelations(links(), { 'blocks-incoming': true, 'relates-to': false })
    expect(toggle(wrapper, 'Depends on').attributes('aria-expanded')).toBe('true')
    expect(toggle(wrapper, 'Relates to').attributes('aria-expanded')).toBe('false')
  })
})
