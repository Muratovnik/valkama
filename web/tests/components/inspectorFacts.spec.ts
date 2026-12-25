/**
 * The card's facts line: the state as its own menu, the registry's marks, and
 * one action — or the reason there is none — decided by who holds the item.
 */
import { defineComponent } from 'vue'

import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import InspectorFacts from '@/widgets/work-item-inspector/components/InspectorFacts.vue'

import WorkItemLabels from '@/features/work-item-labels/WorkItemLabels.vue'

import type { FacetChoiceOption } from '@/entities/work-item/composables/useFacetChoices.ts'
import { FACET_ORDER } from '@/entities/work-item/utils/facets.ts'

import type { PlanningWorkflow, WorkItem } from '@/shared/api/planningModel.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'
import { provideReferenceLinks } from '@/shared/lib/referenceLinks.ts'

import { workItemFixture } from '../fixtures/workItem.ts'

type Link = WorkItem['links'][number]

const QUEUED = {
  state_id: '00000000-0000-4000-8000-000000000004',
  key: 'todo',
  name: 'To do',
  category: 'ready' as const,
  is_terminal: false,
}

function item(overrides: Partial<WorkItem> = {}): WorkItem {
  return { ...workItemFixture('Facts', 1), state: QUEUED, priority: 'medium', ...overrides }
}

function blockedBy(reference: string, terminal: boolean): Link {
  return {
    kind: 'blocks',
    direction: 'incoming',
    work_item_id: '00000000-0000-4000-8000-000000000012',
    reference,
    title: 'The work before',
    state_name: terminal ? 'Done' : 'Development',
    state_category: terminal ? 'completed' : 'active',
    is_terminal: terminal,
    state_unavailable: null,
  }
}

const workflow: PlanningWorkflow = {
  workflow_id: 'workflow',
  name: 'Task workflow',
  initial_state_id: QUEUED.state_id,
  states: [
    { ...QUEUED, position: 0 },
    {
      state_id: '00000000-0000-4000-8000-000000000005',
      key: 'dev',
      name: 'Development',
      category: 'active',
      is_terminal: false,
      position: 1,
    },
  ],
  transitions: [{ from: QUEUED.state_id, to: '00000000-0000-4000-8000-000000000005' }],
}

const choiceStub = {
  name: 'ChoiceSelect',
  props: ['modelValue', 'options', 'label'],
  emits: ['update:modelValue'],
  template: '<span class="choice-stub"><slot name="value" /></span>',
}

function facts(record: WorkItem, props: { busy?: boolean; writable?: boolean } = {}) {
  return mount(InspectorFacts, {
    props: { item: record, workflow, busy: false, writable: true, ...props },
    global: {
      plugins: [createAppI18n('en')],
      stubs: { ChoiceSelect: choiceStub, VIcon: true },
    },
  })
}

/** The facts under a layer that links every item, as the open space's layer does. */
function linkedFacts(record: WorkItem, parent: Pick<WorkItem, 'kind' | 'reference'> | null) {
  const elsewhere = vi.fn()
  const preview = { describe: () => 'preview', render: () => null }
  const wrapper = mount(
    defineComponent({
      components: { InspectorFacts },
      emits: ['open'],
      setup(_, { emit }) {
        provideReferenceLinks((reference) =>
          reference.kind === 'work-item'
            ? {
                title: `Open ${reference.value}`,
                href: `/open/${reference.value}`,
                open: elsewhere,
                preview,
              }
            : null,
        )
        return { record, parent, workflow, open: (to: string) => emit('open', to) }
      },
      template:
        '<InspectorFacts :item="record" :workflow="workflow" :busy="false" writable :parent="parent" @open="open" />',
    }),
    {
      global: {
        plugins: [createAppI18n('en')],
        stubs: { ChoiceSelect: choiceStub, VIcon: true },
      },
    },
  )
  return { elsewhere, wrapper }
}

const actionText = (wrapper: ReturnType<typeof facts>) =>
  wrapper.find('.write-actions').exists() ? wrapper.get('.write-actions').text() : null

describe('the one action a card offers', () => {
  it.each([
    { case: 'nobody holds it', record: item(), says: 'Unassigned' },
    {
      case: 'it waits on an open blocker',
      record: item({ links: [blockedBy('MAIN-12', false)] }),
      says: null,
    },
    {
      case: 'its only blocker has finished',
      record: item({ links: [blockedBy('MAIN-12', true)] }),
      says: 'Unassigned',
    },
    {
      case: 'it is a goal',
      record: item({ kind: 'goal' }),
      says: null,
    },
    {
      case: 'another holds the item',
      record: item({ claim_ref: 'claude' }),
      says: null,
    },
    { case: 'this client holds it', record: item({ claim_ref: 'user' }), says: 'Release' },
    {
      case: 'it is finished',
      record: item({ open: false, state: { ...QUEUED, category: 'completed', is_terminal: true } }),
      says: null,
    },
  ])('says $says when $case', ({ record, says }) => {
    const wrapper = facts(record)
    expect(actionText(wrapper)).toBe(says)
    // A reason is not a button: nothing to press where the facts argue against it.
    const pressable = wrapper.findAll('.write-actions button').map((button) => button.text())
    expect(pressable).toEqual(says ? [says] : [])
  })

  it('offers no action where the card cannot write', () => {
    expect(facts(item(), { writable: false }).find('.write-actions').exists()).toBe(false)
  })
})

describe('the action at rest', () => {
  // «Not assigned» is the fact's value, and it opens a menu, as the state and the priority do. A
  // release stands beside the holder's name and takes the holder away: it is no value.
  it.each([
    { case: 'a claim', record: item(), variant: 'variant-secondary', claims: true },
    {
      case: 'a release',
      record: item({ claim_ref: 'user' }),
      variant: 'variant-text',
      claims: false,
    },
  ])('$case is drawn as $variant, never as the main action', ({ record, variant, claims }) => {
    const button = facts(record).get('.write-actions button')
    expect(button.classes()).toContain(variant)
    expect(button.classes()).not.toContain('variant-primary')
    expect(button.classes().includes('write-action-claim')).toBe(claims)
  })
})

/** A menu of the facts by its class, wherever the registry's order stands it. */
function menuOf(wrapper: ReturnType<typeof facts>, name: string) {
  const menu = wrapper.findAllComponents(choiceStub).find((found) => found.classes(name))
  if (!menu) throw new Error(`no ${name} menu`)
  return menu
}

/** The menu that moves the state. */
const stateMenu = (wrapper: ReturnType<typeof facts>) => menuOf(wrapper, 'card-state')

describe('the state as the menu that moves it', () => {
  it('names where the item is, unchoosable, above where it may go', () => {
    const chip = stateMenu(facts(item()))
    expect(chip.props('modelValue')).toBe('todo')
    expect(chip.props('label')).toBe('State: To do. Move to another state')
    const options = chip.props('options') as FacetChoiceOption[]
    expect(options.map((option) => ({ ...option, mark: undefined }))).toEqual([
      { value: 'todo', label: 'To do', disabled: true },
      { value: 'dev', label: 'Development' },
    ])
    // Each is drawn as the chip draws the state: its dot in its category's tone.
    expect(options.map(({ mark }) => mark.tone.dimension)).toEqual([
      'work-item-state',
      'work-item-state',
    ])
    expect(chip.text()).toBe('To do')
  })

  it('asks for a move to another state, and not while a write is in flight', async () => {
    const idle = facts(item())
    stateMenu(idle).vm.$emit('update:modelValue', 'dev')
    stateMenu(idle).vm.$emit('update:modelValue', 'todo')
    expect(idle.emitted('fact')).toEqual([[{ state: 'dev' }]])

    const busy = facts(item(), { busy: true })
    stateMenu(busy).vm.$emit('update:modelValue', 'dev')
    expect(busy.emitted('fact')).toBeUndefined()
  })

  // A question waiting is a way to answer it, said as the verb: the state already says the
  // agent waits, and a button drawn as a status read as one more fact.
  it('offers to answer a question that waits, with its sign, and goes to it', async () => {
    const asked = mount(InspectorFacts, {
      props: { item: item(), workflow, busy: false, writable: true, asking: true },
      global: {
        plugins: [createAppI18n('en')],
        stubs: { ChoiceSelect: choiceStub },
      },
    })
    const button = asked.get('.card-question')
    expect(button.element.tagName).toBe('BUTTON')
    expect(button.text()).toBe('Answer')
    expect(button.find('svg').classes()).toContain('lucide-message-square')
    expect(button.find('[data-dimension]').exists()).toBe(false)
    await button.trigger('click')
    expect(asked.emitted('question')).toHaveLength(1)
    expect(facts(item()).find('.card-question').exists()).toBe(false)
  })

  it('is a plain state where nothing can move it', () => {
    const wrapper = facts(item(), { writable: false })
    expect(wrapper.findComponent(choiceStub).exists()).toBe(false)
    expect(wrapper.get('.card-state').attributes('data-dimension')).toBe('work-item-state')
  })
})

/** The menu that changes the priority, wherever the registry's order stands it. */
const priorityMenu = (wrapper: ReturnType<typeof facts>) => menuOf(wrapper, 'card-priority')

/** What the head's rows are called, top to bottom. */
const rowLabels = (wrapper: ReturnType<typeof facts>) =>
  wrapper.findAll('.card-row-label').map((label) => label.text())

describe('the priority as the menu that changes it', () => {
  it('offers the four priorities, most pressing first, each as one line of its word', () => {
    const menu = priorityMenu(facts(item()))
    expect(menu.props('modelValue')).toBe('medium')
    expect(menu.props('label')).toBe('Priority: Medium. Change it')
    const options = menu.props('options') as FacetChoiceOption[]
    // Each is drawn as the chosen priority is, by its own glyph.
    expect(options.map(({ mark }) => mark.glyph)).toEqual([
      'priority-urgent',
      'priority-high',
      'priority-medium',
      'priority-low',
    ])
    // A level carries no note: the menu shows its mark and word only.
    expect(options.some((option) => 'description' in option)).toBe(false)
    expect(options.map((option) => ({ ...option, mark: undefined }))).toEqual([
      { value: 'urgent', label: 'Urgent' },
      { value: 'high', label: 'High' },
      { value: 'medium', label: 'Medium' },
      { value: 'low', label: 'Low' },
    ])
  })

  it('asks for another priority, not for the one it has, and not while a write is in flight', () => {
    const idle = facts(item())
    priorityMenu(idle).vm.$emit('update:modelValue', 'medium')
    priorityMenu(idle).vm.$emit('update:modelValue', 'urgent')
    expect(idle.emitted('fact')).toEqual([[{ priority: 'urgent' }]])

    const busy = facts(item(), { busy: true })
    priorityMenu(busy).vm.$emit('update:modelValue', 'urgent')
    expect(busy.emitted('fact')).toBeUndefined()
  })

  it('is the plain mark where the card cannot write', () => {
    const wrapper = facts(item({ priority: 'high' }), { writable: false })
    expect(wrapper.findComponent(choiceStub).exists()).toBe(false)
    expect(wrapper.get('[data-facet="priority"]').text()).toBe('High')
  })
})

const inState = (category: 'blocked' | 'deferred', links: Link[] = []) => {
  const state = {
    state_id: `state-${category}`,
    key: category,
    name: category,
    category,
    is_terminal: false,
  }
  return facts(item({ state, labels: ['platform'], links }))
}

describe('each fact in a row that says what it is', () => {
  // One registry orders every surface: the rows stand in `FACET_ORDER`, as the new-task form's
  // fields do, not in the template's order, which had stood the parent before the labels.
  it('names each fact in a row, in the order every surface reads an item’s facets', () => {
    const record = item({ labels: ['platform'], parent_id: '00000000-0000-4000-8000-000000000099' })
    const wrapper = mount(InspectorFacts, {
      props: {
        item: record,
        workflow,
        busy: false,
        writable: true,
        parent: { reference: 'MAIN-9', kind: 'goal' },
      },
      global: {
        plugins: [createAppI18n('en')],
        stubs: { ChoiceSelect: choiceStub, VIcon: true },
      },
    })
    expect(rowLabels(wrapper)).toEqual(['Priority', 'State', 'Labels', 'Held by', 'Parent'])
    const rows = {
      priority: 'Priority',
      state: 'State',
      labels: 'Labels',
      holder: 'Held by',
      parent: 'Parent',
    }
    expect(rowLabels(wrapper)).toEqual(
      FACET_ORDER.filter((facet) => facet in rows).map((facet) => rows[facet as keyof typeof rows]),
    )
  })

  // Put-off work says why behind its «i», so its rows stand as any card's do.
  it('keeps that order on put-off work, and says the state first only where work is stopped', () => {
    expect(rowLabels(inState('deferred'))).toEqual(['Priority', 'State', 'Labels', 'Held by'])
    expect(rowLabels(inState('blocked'))).toEqual(['State', 'Held by', 'Priority', 'Labels'])
    // Unfinished work in its way does not stop what is put off anyway.
    const waiting = inState('deferred', [blockedBy('MAIN-12', false)])
    expect(rowLabels(waiting)).toEqual(['Priority', 'State', 'Labels', 'Held by'])
  })

  it('has no labels row where there are none and none can be attached', () => {
    expect(rowLabels(facts(item()))).toContain('Labels')
    expect(rowLabels(facts(item(), { writable: false }))).not.toContain('Labels')
  })
})

describe('the marks beside the state', () => {
  it('colours an urgent priority and keeps the default one quiet', () => {
    const urgent = facts(item({ priority: 'urgent' })).get('[data-facet="priority"]')
    expect(urgent.attributes('data-tone')).toBe('danger')
    expect(urgent.text()).toBe('Urgent')
    const medium = facts(item()).get('[data-facet="priority"]')
    expect(medium.attributes('data-tone')).toBe('neutral')
    expect(medium.classes()).toContain('quiet')
  })

  it('names the goal where the host knows its reference', () => {
    const record = item({ parent_id: '00000000-0000-4000-8000-000000000099' })
    expect(facts(record).find('[data-facet="parent"]').exists()).toBe(false)
  })

  // The goal is an item link, as a number in text is: the address and the hover card of the
  // layers above, a press through the card's own departure, and the goal's sign before it.
  it('draws a goal parent as the goal sign and a link that opens through the card', async () => {
    const record = item({ parent_id: '00000000-0000-4000-8000-000000000099' })
    const { elsewhere, wrapper } = linkedFacts(record, { reference: 'QA-9', kind: 'goal' })
    const sign = wrapper.get('[data-facet="parent"]')
    expect(sign.attributes('data-kind')).toBe('goal')
    expect(sign.find('svg').classes()).toContain('lucide-layers')
    const link = wrapper.get('.card-parent a')
    expect(link.attributes('href')).toBe('/open/QA-9')
    expect(link.text()).toBe('QA-9')
    await link.trigger('click', { button: 0 })
    expect(wrapper.emitted('open')).toEqual([['QA-9']])
    expect(elsewhere).not.toHaveBeenCalled()
  })

  // A card its address opens stands before its space is read, and only the space knows the
  // parent's kind: the record's own reference names it meanwhile, where the row said nothing.
  it('names the parent by the record while the space is still being read', () => {
    const record = item({ parent_id: '00000000-0000-4000-8000-000000000099', parent: 'QA-9' })
    const { wrapper } = linkedFacts(record, null)
    expect(wrapper.findAll('.card-row-label').map((label) => label.text())).toContain('Parent')
    expect(wrapper.get('.card-parent a').text()).toBe('QA-9')
  })

  // Any item may be a parent: a task holding others is named «Parent» and drawn by a task's
  // sign, never by the goal's.
  it.each([
    { kind: 'task', icon: 'lucide-square-check', word: 'Task' },
    { kind: 'bug', icon: 'lucide-bug', word: 'Bug' },
  ] as const)('draws a $kind parent by its own kind, not as a goal', ({ kind, icon, word }) => {
    const record = item({ parent_id: '00000000-0000-4000-8000-000000000099' })
    const { wrapper } = linkedFacts(record, { reference: 'QA-9', kind })
    const names = wrapper.findAll('.card-row-label').map((label) => label.text())
    expect(names).toContain('Parent')
    expect(names).not.toContain('Goal')
    const sign = wrapper.get('[data-facet="parent"]')
    expect(sign.attributes('data-kind')).toBe(kind)
    expect(sign.find('svg').classes()).toContain(icon)
    expect(sign.find('svg').classes()).not.toContain('lucide-layers')
    expect(sign.html()).not.toContain('Goal')
    expect(sign.html()).toContain(word)
  })

  it('links the blocker a reason waits on, through the card', async () => {
    const { wrapper } = linkedFacts(item({ links: [blockedBy('QA-12', false)] }), null)
    const link = wrapper.get('[data-hindrance="link"] a')
    expect(link.attributes('href')).toBe('/open/QA-12')
    await link.trigger('click', { button: 0 })
    expect(wrapper.emitted('open')).toEqual([['QA-12']])
  })

  it('adds a pressed label to the filter', async () => {
    const wrapper = facts(item({ labels: ['platform', 'phase-1'] }))
    const chips = wrapper.findAll('.card-labels .label-chip')
    expect(chips.map((chip) => chip.attributes('aria-label'))).toEqual([
      'Filter: label platform',
      'Filter: label phase-1',
    ])
    expect(chips.every((chip) => chip.attributes('tabindex') === undefined)).toBe(true)
    await chips[1].trigger('click')
    expect(wrapper.emitted('filter')).toEqual([[{ facet: 'labels', value: 'phase-1' }]])
  })

  it('changes the labels through their picker, and a chip only filters', () => {
    const wrapper = facts(item({ labels: ['platform', 'phase-1'] }))
    // No × at a chip's end: a chip filters, and the «+» opens the picker.
    expect(
      wrapper.findAll('.card-labels button').map((button) => button.attributes('aria-label')),
    ).toEqual(['Filter: label platform', 'Filter: label phase-1', 'Add a label'])
    wrapper.getComponent(WorkItemLabels).vm.$emit('labels', ['phase-1'])
    expect(wrapper.emitted('fact')).toEqual([[{ labels: ['phase-1'] }]])
    expect(wrapper.emitted('filter')).toBeUndefined()

    const read = facts(item({ labels: ['platform'] }), { writable: false })
    expect(
      read.findAll('.card-labels button').map((button) => button.attributes('aria-label')),
    ).toEqual(['Filter: label platform'])
  })
})
