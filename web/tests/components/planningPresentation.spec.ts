import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import GraphNodeCard from '@/widgets/work-item-graph/components/GraphNodeCard.vue'
import type { PlacedNode } from '@/widgets/work-item-graph/utils/graphGeometry.ts'
import InspectorFacts from '@/widgets/work-item-inspector/components/InspectorFacts.vue'
import WorkItemList from '@/widgets/work-item-views/components/WorkItemList.vue'
import WorkItemTile from '@/widgets/work-item-views/components/WorkItemTile.vue'

import type { WorkItem, WorkItemBrief } from '@/shared/api/planningModel.ts'
import { messages } from '@/shared/i18n/index.ts'
import { tooltipOf } from '@/shared/ui/tooltipAnchors.ts'

import cameBack from '../fixtures/server/card-came-back.json'
import { stateOf } from '../fixtures/workItem.ts'
import { hintOf } from '../support/hint.ts'

function workItem(overrides: Partial<WorkItemBrief> = {}): WorkItemBrief {
  return {
    work_item_id: '00000000-0000-4000-8000-000000000340',
    planning_space_id: '00000000-0000-4000-8000-000000000001',
    reference: 'QA-340',
    number: 340,
    title: 'Centralize semantic presentation',
    kind: 'task',
    priority: 'medium',
    state: {
      state_id: '00000000-0000-4000-8000-000000000002',
      key: 'blocked',
      name: 'Blocked',
      category: 'blocked',
      is_terminal: false,
    },
    claim_ref: '',
    claim_state: null,
    parent_id: null,
    labels: [],
    projects: [],
    source: '',
    checklist: [],
    revision: 1,
    created_at: '2026-08-30T10:00:00Z',
    updated_at: '2026-08-30T10:00:00Z',
    open: true,
    container_state: null,
    acceptance: null,
    started_at: null,
    waits_for: [],
    workable: false,
    withheld: ['not_ready'],
    lapsed_claim: null,
    comment_count: 0,
    ...overrides,
  }
}

function placedNode(overrides: Partial<PlacedNode> = {}): PlacedNode {
  return { ...workItem(), x: 0, y: 0, width: 264, height: 112, frameId: 'none', ...overrides }
}

function fullWorkItem(overrides: Partial<WorkItem> = {}): WorkItem {
  return {
    ...workItem(),
    claim: null,
    description: '',
    summary: null,
    summary_comment_id: null,
    links: [],
    refs: [],
    comments: [],
    events: [],
    ...overrides,
  }
}

function i18n() {
  return createI18n({ legacy: false, locale: 'en', messages })
}

describe('Planning semantic presentation', () => {
  it('draws who is on the work after its state in the list, and nobody on finished work', async () => {
    const item = workItem({ claim_ref: 'claude', claim_state: 'live' })
    const wrapper = mount(WorkItemList, {
      props: { items: [item], links: [] },
      global: { plugins: [i18n()] },
    })
    // The list draws its rows once it has measured its own width.
    await flushPromises()
    const holder = () => wrapper.find('.list-row [data-facet="holder"]')
    expect(holder().find('svg').exists()).toBe(true)
    expect(hintOf(holder())).toBe('Held by claude')
    await wrapper.setProps({
      items: [{ ...item, open: false, state: { ...stateOf(item), is_terminal: true } }],
    })
    expect(holder().exists()).toBe(false)
    expect(wrapper.get('tbody').text()).not.toContain('claude')
  })

  it('says the holder and a stale claim with one glyph, and only while the work is open', async () => {
    const wrapper = mount(WorkItemTile, {
      props: { item: workItem({ claim_ref: 'codex', claim_state: 'live' }) },
      global: { plugins: [i18n()] },
    })
    // A glyph, its words the hover and the name: no name and no «Stale claim» on the sheet.
    const holder = () => wrapper.get('.tile-facts [data-facet="holder"]')
    expect(holder().find('svg').exists()).toBe(true)
    expect(holder().get('.facet-word').classes()).toContain('facet-word-hidden')
    expect(holder().text()).toBe('Held by codex')
    expect(hintOf(holder())).toBe('Held by codex')
    expect(holder().attributes('data-tone')).toBe('neutral')
    expect(wrapper.find('[data-dimension="claim-lease"]').exists()).toBe(false)

    await wrapper.setProps({ item: workItem({ claim_ref: 'codex', claim_state: 'stale' }) })
    expect(holder().text()).toBe('Held by codex — the claim is stale')
    expect(hintOf(holder())).toBe('Held by codex — the claim is stale')
    expect(holder().attributes('data-tone')).toBe('warning')
    expect(wrapper.find('[data-dimension="claim-lease"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Stale claim')

    await wrapper.setProps({
      item: workItem({
        claim_ref: 'codex',
        claim_state: 'stale',
        open: false,
        state: { ...stateOf(workItem()), is_terminal: true },
      }),
    })
    // Finished work: the claim is history, so the holder is not printed.
    expect(wrapper.find('[data-facet="holder"]').exists()).toBe(false)
  })

  it('says why a blocked task stands under its title, and nothing where nothing was said', async () => {
    const blocked_reason = 'Waits for the `export` key'
    const wrapper = mount(WorkItemTile, {
      props: { item: workItem({ blocked_reason }) },
      global: { plugins: [i18n()] },
    })
    const reason = wrapper.get('[data-part="blocked-reason"]')
    expect(reason.text()).toBe('Blocking reason Waits for the export key')
    const described = wrapper.get('.tile-open').attributes('aria-describedby') ?? ''
    expect(described.split(' ')).toContain(reason.attributes('id'))
    expect(reason.findAll('a, button')).toHaveLength(0)

    await wrapper.setProps({ item: workItem() })
    expect(wrapper.find('[data-part="blocked-reason"]').exists()).toBe(false)
  })

  it('says on a ready task what the last watch to fire on it brought, after no sign of a wait', async () => {
    const [outcome] = cameBack.state.payload.work_item.wait_outcomes
    const later = {
      ...outcome,
      event_id: 341,
      outcome_message: { key: 'signal', values: { signal: 'key-checked', did: null } },
      note: 'by `hand`',
    }
    const item = workItem({ wait_outcomes: [outcome, later] as WorkItemBrief['wait_outcomes'] })
    const wrapper = mount(WorkItemTile, { props: { item }, global: { plugins: [i18n()] } })
    const came = wrapper.get('[data-part="outcome-reason"]')
    expect(came.text()).toBe('The condition came: the signal key-checked came')
    const described = wrapper.get('.tile-open').attributes('aria-describedby') ?? ''
    expect(described.split(' ')).toContain(came.attributes('id'))

    const sign = came.get('svg').html()
    const ran_out = {
      ...later,
      state: 'expired',
      outcome_message: { key: 'ran_out', values: {} },
    }
    const over = [outcome, ran_out] as WorkItemBrief['wait_outcomes']
    await wrapper.setProps({ item: { ...item, wait_outcomes: over } })
    const ended = wrapper.get('[data-part="outcome-reason"]')
    expect(ended.text()).toBe('The wait ended: the time ran out; the condition did not come')
    expect(ended.get('svg').html()).not.toBe(sign)

    // Blocked, the task says why it stands: its card says the outcome beside that.
    await wrapper.setProps({ item: { ...item, blocked_reason: 'The key is wrong' } })
    expect(wrapper.find('[data-part="outcome-reason"]').exists()).toBe(false)
    expect(wrapper.get('[data-part="blocked-reason"]').text()).toContain('The key is wrong')
  })

  it('prints kind and priority as glyphs around the reference, and leaves a plain task without one', async () => {
    const wrapper = mount(WorkItemTile, {
      attachTo: document.body,
      props: { item: workItem({ priority: 'urgent', kind: 'improvement' }) },
      global: { plugins: [i18n()] },
    })
    const priority = wrapper.get('.tile-line [data-facet="priority"]')
    expect(priority.attributes('data-tone')).toBe('danger')
    expect(priority.find('svg').exists()).toBe(true)
    // The word is the glyph's name, not text on the sheet.
    expect(priority.get('.facet-word').classes()).toContain('facet-word-hidden')
    expect(priority.get('.facet-word').text()).toBe('Urgent')
    const kind = wrapper.get('.tile-line [data-facet="kind"]')
    expect(kind.get('.facet-word').classes()).toContain('facet-word-hidden')
    expect(kind.get('.facet-word').text()).toBe('Improvement')
    expect(tooltipOf(kind.element)).toMatchObject({ kind: 'name', text: 'Improvement' })
    expect(wrapper.get('.work-item-tile').attributes('data-tone')).toBeUndefined()
    // Read, not pressed: the glyphs are no buttons, and the one Tab stop says them.
    expect(wrapper.get('.tile-line').findAll('button')).toHaveLength(0)
    const described = wrapper.get('.tile-open').attributes('aria-describedby') ?? ''
    expect(described.split(' ')).toContain(wrapper.get('.tile-lead').attributes('id'))
    // The kind, the reference, the priority: the order every surface reads an item in.
    const head = wrapper
      .findAll('.tile-lead [data-facet], .tile-lead .tile-reference')
      .map((part) => part.attributes('data-facet') ?? 'reference')
    expect(head).toEqual(['kind', 'reference', 'priority'])

    await wrapper.setProps({ item: workItem({ priority: 'high' }) })
    expect(wrapper.get('[data-facet="priority"]').attributes('data-tone')).toBe('warning')
    expect(wrapper.find('[data-facet="kind"]').exists()).toBe(false)

    // Medium is the norm and has a mark of its own in the quiet ink: with none a tile reads as one
    // whose priority nobody set. A plain task has none, and the line's words are the reference.
    await wrapper.setProps({ item: workItem({ priority: 'medium' }) })
    const marks = wrapper.findAll('.tile-lead [data-facet]')
    expect(marks.map((mark) => mark.attributes('data-facet'))).toEqual(['priority'])
    expect(marks[0].attributes('data-tone')).toBe('neutral')
    expect(wrapper.get('.tile-line .tile-reference').text()).toBe('QA-340')
    wrapper.unmount()
  })

  it('names an open blocker on the tile and never says the item is workable', async () => {
    const wrapper = mount(WorkItemTile, {
      props: {
        item: workItem({ workable: true, state: { ...stateOf(workItem()), category: 'triage' } }),
      },
      global: { plugins: [i18n()] },
    })
    expect(wrapper.text()).not.toMatch(/workable/iu)
    expect(wrapper.find('[data-facet="readiness"]').exists()).toBe(false)

    await wrapper.setProps({ waitingOn: 'QA-12' })
    const waiting = wrapper.get('.tile-line [data-facet="readiness"]')
    // The line draws the glyph and the reference; the sentence is the name.
    expect(waiting.get('.facet-word').text()).toBe('QA-12')
    expect(waiting.get('.facet-word-hidden').text()).toBe('Waiting on QA-12')
    expect(waiting.attributes('data-tone')).toBe('danger')
    // Folded short of room, the glyph still tells the pointer what it stands for; unfolded,
    // the hint waits, since the reference it would repeat is on the line.
    expect(hintOf(waiting)).toBe('Waiting on QA-12')
    expect(tooltipOf(waiting.element)?.kind).toBe('clipped')
    // The title owns its clipped words so the open target can also show the date on focus.
    const open = wrapper.get('.tile-open')
    const described = open.attributes('aria-describedby') ?? ''
    expect(described.split(' ')).toContain(wrapper.get('.tile-exceptions').attributes('id'))
    expect(open.text()).toContain('QA-340')
    const title = open.get('.tile-title')
    expect(hintOf(title)).toBe(workItem().title)
    expect(tooltipOf(title.element)?.kind).toBe('clipped')
    expect(described.split(' ').some((id) => id.startsWith('tooltip-'))).toBe(false)
  })

  it('gives ready and active ownership precedence over the workflow marker', async () => {
    const wrapper = mount(GraphNodeCard, {
      props: { node: placedNode(), ready: false, recessed: false },
      global: { plugins: [i18n()], stubs: { Handle: true } },
    })

    expect(wrapper.get('.flow-node-card').attributes('data-tone')).toBe('danger')

    // Held work is moving, so it takes the hue of work under way, not of
    // finished work.
    await wrapper.setProps({ node: placedNode({ claim_ref: 'codex' }) })
    expect(wrapper.get('.flow-node-card').attributes('data-tone')).toBe('info')
    expect(wrapper.get('.flow-node-owner').text()).toContain('Held by')

    await wrapper.setProps({ ready: true })
    expect(wrapper.get('.flow-node-card').attributes('data-tone')).toBe('neutral')
    expect(wrapper.get('.flow-node-card').classes()).toContain('ready')

    await wrapper.setProps({
      ready: false,
      node: placedNode({
        claim_ref: 'codex',
        open: false,
        state: { ...stateOf(workItem()), is_terminal: true },
      }),
    })
    expect(wrapper.get('.flow-node-card').attributes('data-tone')).toBe('danger')
    expect(wrapper.get('.flow-node-owner').text()).toContain('Held by')
  })

  it('renders the inspector state from its shared workflow-state presentation', () => {
    // With no way to move it, the state is the plain mark the board draws.
    const wrapper = mount(InspectorFacts, {
      props: { item: fullWorkItem(), workflow: null, busy: false, writable: true },
      global: { plugins: [i18n()], stubs: { VIcon: true } },
    })

    expect(wrapper.get('.card-state').attributes('data-tone')).toBe('danger')
  })
})
