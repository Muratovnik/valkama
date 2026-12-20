/**
 * The view's menu and a saved view this build does not read: it is removed from the
 * owner's settings as the space opens, and the menu names it once, before its entries.
 * The menu itself, its keys and its focus, is `VMenu`'s; this reads the entries it is
 * handed and answers its close as the real menu does.
 */
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent } from 'vue'
import { createI18n } from 'vue-i18n'

import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it } from 'vitest'

import PlanningViewMenu from '@/pages/planning/PlanningViewMenu.vue'

import { messages, pluralRules } from '@/shared/i18n/index.ts'
import { readSavedViews } from '@/shared/lib/savedViews.ts'
import type { SavedView, SavedViews } from '@/shared/lib/savedViews.ts'
import type { ChoiceOption } from '@/shared/ui/choiceControls.ts'
import type { MenuEntry } from '@/shared/ui/menuEntries.ts'

const PLACE = 'scope:MAIN'
const OTHER = 'scope:SIDE'
const STORAGE = 'valkama-settings'

const MenuStub = defineComponent({
  name: 'VMenu',
  props: {
    entries: { type: Array as () => MenuEntry[], required: true },
    label: { type: String, required: true },
  },
  emits: ['close'],
  template: '<div class="menu-stub" :aria-label="label" />',
})

const SelectStub = {
  name: 'ChoiceSelect',
  props: {
    label: { type: String, required: true },
    modelValue: { type: String, required: true },
    options: { type: Array as () => ChoiceOption[], required: true },
  },
  emits: ['update:modelValue'],
  template: '<div />',
}

const DialogStub = {
  name: 'DialogFrame',
  props: { open: Boolean },
  template: '<div v-if="open"><slot /></div>',
}

function store(views: SavedViews) {
  localStorage.setItem(STORAGE, JSON.stringify({ views }))
}

const stored = () => readSavedViews(JSON.parse(localStorage.getItem(STORAGE) ?? '{}').views)

function menu(locale = 'en') {
  setActivePinia(createPinia())
  return mount(PlanningViewMenu, {
    props: { view: 'kanban', grouping: 'none', place: PLACE, state: { view: 'kanban' } },
    global: {
      plugins: [createI18n({ legacy: false, locale, messages, pluralRules })],
      stubs: { VMenu: MenuStub, SaveViewDialog: true },
    },
  })
}

function savedMenu(wrapper: ReturnType<typeof menu>) {
  const saved = wrapper
    .findAllComponents(MenuStub)
    .find((component) => component.props('entries').some((entry) => entry.key === 'save'))
  if (!saved) throw new Error('Missing saved views menu')
  return saved
}

const entriesOf = (wrapper: ReturnType<typeof menu>) => savedMenu(wrapper).props('entries')

const noteOf = (wrapper: ReturnType<typeof menu>) =>
  entriesOf(wrapper).find((entry) => entry.kind === 'note')?.label

beforeEach(() => {
  localStorage.clear()
})

describe('the view menu and a saved view this build does not read', () => {
  it('keeps malformed links in storage without offering a view of the wrong scope', () => {
    const views: SavedView[] = [
      { name: 'Bad chain', state: { chain: 'bad' } },
      { name: 'Bad branch', state: { chain: 'MAIN-1', branch: 'bad' } },
      { name: 'Tree', state: { chain: 'MAIN-1', chain_scope: 'tree' } },
    ]
    store({ [PLACE]: views })
    const wrapper = menu()
    const listed = entriesOf(wrapper).find((entry) => entry.key === 'views')
    expect(listed?.kind === 'choice' && listed.options.map((option) => option.label)).toEqual([
      'Tree',
    ])
    expect(noteOf(wrapper)).toContain('“Bad chain”, “Bad branch”')
    expect(stored()[PLACE]).toEqual(views)
  })

  it('removes such views from the settings and names them once, before its entries', async () => {
    store({
      [PLACE]: [
        { name: 'Lanes', state: { view: 'kanban', group: 'goal' } },
        { name: 'Former lanes', state: { view: 'kanban', group: 'former' } },
        { name: 'Old column', state: { view: 'kanban', cat: 'queued' } },
        { name: 'Old scope', state: { chain: 'MAIN-1', chain_scope: 'former' } },
        { name: 'Tree', state: { chain: 'MAIN-1', chain_scope: 'tree' } },
      ],
      // Another space's views wait until that space is opened.
      [OTHER]: [{ name: 'Former lanes', state: { group: 'former' } }],
    })
    const wrapper = menu()

    expect(entriesOf(wrapper)[0]).toMatchObject({ kind: 'note', key: 'dropped' })
    expect(noteOf(wrapper)).toBe(
      'Removed views with values this version does not know: “Former lanes”, “Old column”, “Old scope”',
    )
    const listed = entriesOf(wrapper).find((entry) => entry.key === 'views')
    expect(listed?.kind === 'choice' && listed.options.map((option) => option.label)).toEqual([
      'Lanes',
      'Tree',
    ])
    expect(stored()[PLACE]?.map((view) => view.name)).toEqual(['Lanes', 'Tree'])
    expect(stored()[OTHER]?.map((view) => view.name)).toEqual(['Former lanes'])

    // Once the menu that said so has closed, it says it no more, nor after a reload. A menu
    // closes a moment after the space opened, never in the tick of the write that opening made.
    await wrapper.vm.$nextTick()
    savedMenu(wrapper).vm.$emit('close')
    await wrapper.vm.$nextTick()
    expect(noteOf(wrapper)).toBeUndefined()
    wrapper.unmount()
    expect(noteOf(menu())).toBeUndefined()
  })

  it('names one view in the singular, in Russian too', () => {
    store({ [PLACE]: [{ name: 'Старые колонки', state: { cat: 'queued' } }] })
    expect(noteOf(menu('ru'))).toBe(
      'Убран вид со значениями, которых эта версия не знает: «Старые колонки»',
    )
    expect(stored()[PLACE]).toBeUndefined()
  })

  it('names several views in Russian as the plural the note takes', () => {
    store({
      [PLACE]: [
        { name: 'Старые колонки', state: { cat: 'queued' } },
        { name: 'Старые полосы', state: { group: 'former' } },
      ],
    })
    expect(noteOf(menu('ru'))).toBe(
      'Убраны виды со значениями, которых эта версия не знает: «Старые колонки», «Старые полосы»',
    )
  })

  it('names the views it removed though the menu went before it was opened, and after a reload', async () => {
    store({
      [PLACE]: [
        { name: 'Lanes', state: { view: 'kanban', group: 'goal' } },
        { name: 'Former lanes', state: { view: 'kanban', group: 'former' } },
      ],
    })
    // The space was opened and left, and the page reloaded, with the menu never opened.
    menu().unmount()
    expect(stored()[PLACE]?.map((view) => view.name)).toEqual(['Lanes'])
    menu().unmount()
    const wrapper = menu()
    expect(noteOf(wrapper)).toBe(
      'Removed a view with values this version does not know: “Former lanes”',
    )

    // Said once, whichever menu said it: the next one, and the next page, say nothing.
    savedMenu(wrapper).vm.$emit('close')
    await wrapper.vm.$nextTick()
    expect(noteOf(wrapper)).toBeUndefined()
    wrapper.unmount()
    expect(noteOf(menu())).toBeUndefined()
  })

  it('names a view only in the space it was removed from', () => {
    store({ [OTHER]: [{ name: 'Former lanes', state: { group: 'former' } }] })
    setActivePinia(createPinia())
    mount(PlanningViewMenu, {
      props: { view: 'kanban', grouping: 'none', place: OTHER, state: { view: 'kanban' } },
      global: {
        plugins: [createI18n({ legacy: false, locale: 'en', messages, pluralRules })],
        stubs: { VMenu: MenuStub, SaveViewDialog: true },
      },
    }).unmount()
    expect(noteOf(menu())).toBeUndefined()
  })

  it('says nothing and keeps every view this build reads', () => {
    const views: SavedViews = {
      [PLACE]: [
        { name: 'Lanes', state: { view: 'kanban', group: 'goal' } },
        { name: 'Bugs', state: { view: 'list', kind: 'bug,stage', cat: 'triage,%-ready' } },
      ],
    }
    store(views)
    const wrapper = menu()
    expect(noteOf(wrapper)).toBeUndefined()
    expect(stored()).toEqual(views)
  })
})

/** The menu of a board offering every grouping, in the order given. */
function ordered(sort: { descending: boolean; key: 'created' | 'queue' | 'title' | 'waiting' }) {
  setActivePinia(createPinia())
  return mount(PlanningViewMenu, {
    props: {
      view: 'kanban',
      grouping: 'stage',
      groupings: ['none', 'goal', 'stage', 'project'],
      place: PLACE,
      sort,
      state: { view: 'kanban' },
    },
    global: {
      plugins: [createI18n({ legacy: false, locale: 'en', messages, pluralRules })],
      stubs: {
        VMenu: MenuStub,
        SaveViewDialog: true,
        DialogFrame: DialogStub,
        ChoiceSelect: SelectStub,
      },
    },
  })
}
const choice = (wrapper: ReturnType<typeof ordered>, key: string) => {
  const found = wrapper
    .findAllComponents(MenuStub)
    .flatMap((menu) => menu.props('entries'))
    .find((entry) => entry.key === key)
  if (found?.kind !== 'choice') throw new Error(`no choice ${key}`)
  return found
}
const labels = (wrapper: ReturnType<typeof ordered>, key: string) =>
  choice(wrapper, key).options.map((option) => option.label)

async function openOrdering(wrapper: ReturnType<typeof ordered>) {
  await wrapper.get('button[aria-label^="Sort:"]').trigger('click')
  const [sort, direction] = wrapper.findAllComponents(SelectStub)
  if (!sort || !direction) throw new Error('Opening sorting must expose both fields')
  return { sort, direction }
}

it('marks and offers to delete the chosen view among two with equal state', async () => {
  const state = { view: 'kanban' }
  store({
    [PLACE]: [
      { name: 'First', state },
      { name: 'Second', state },
    ],
  })
  const wrapper = menu()
  expect(choice(wrapper, 'views').value).toBe('First')
  choice(wrapper, 'views').select('Second')
  await wrapper.vm.$nextTick()
  expect(wrapper.emitted('state')).toEqual([[state]])
  expect(choice(wrapper, 'views').value).toBe('Second')
  const remove = entriesOf(wrapper).find((entry) => entry.key === 'delete')
  expect(remove?.label).toContain('Second')
  if (remove?.kind !== 'action') throw new Error('No delete action')
  remove.select()
  await wrapper.vm.$nextTick()
  expect(stored()[PLACE]?.map((view) => view.name)).toEqual(['First'])
})

describe('the view menu’s grouping and order', () => {
  it('offers every grouping the view has, and the one in force chosen', () => {
    const wrapper = ordered({ key: 'queue', descending: false })
    expect(labels(wrapper, 'grouping')).toEqual([
      'No grouping',
      'By goal',
      'By stage',
      'By project',
    ])
    expect(choice(wrapper, 'grouping').value).toBe('stage')
    choice(wrapper, 'grouping').select('project')
    expect(wrapper.emitted('group')).toEqual([['project']])
  })

  it('shows one sorting action, with the five orders and direction behind it', async () => {
    const wrapper = ordered({ key: 'created', descending: true })
    expect(
      wrapper
        .findAllComponents(MenuStub)
        .map((menu) => menu.props('entries').map(({ key, kind, label }) => ({ key, kind, label }))),
    ).toEqual([
      [{ key: 'mode', kind: 'choice', label: 'View' }],
      [{ key: 'grouping', kind: 'choice', label: 'Grouping' }],
      [{ key: 'save', kind: 'action', label: 'Save view…' }],
    ])
    expect(wrapper.get('button[aria-haspopup="dialog"]').attributes('aria-label')).toBe(
      'Sort: Created…',
    )
    expect(wrapper.findComponent(SelectStub).exists()).toBe(false)
    const { sort, direction } = await openOrdering(wrapper)
    expect((sort.props('options') as ChoiceOption[]).map((option) => option.value)).toEqual([
      'queue',
      'waiting',
      'updated',
      'created',
      'priority',
    ])
    expect(sort.props('modelValue')).toBe('created')
    // The end a key reads first leads: the newest filed for the filing time.
    expect((direction.props('options') as ChoiceOption[]).map((option) => option.value)).toEqual([
      'true',
      'false',
    ])
    expect(direction.props('modelValue')).toBe('true')
  })

  it('asks for an order from the end it reads first, and keeps the key when turned over', async () => {
    const wrapper = ordered({ key: 'queue', descending: false })
    const { sort, direction } = await openOrdering(wrapper)
    sort.vm.$emit('update:modelValue', 'priority')
    direction.vm.$emit('update:modelValue', 'true')
    expect(wrapper.emitted('sort')).toEqual([
      [{ key: 'priority', descending: true }],
      [{ key: 'queue', descending: true }],
    ])
  })

  it('starts with the longest wait and offers the shortest first on reversal', async () => {
    const wrapper = ordered({ key: 'queue', descending: false })
    const { sort } = await openOrdering(wrapper)
    expect(
      (sort.props('options') as ChoiceOption[]).find((option) => option.value === 'waiting')?.label,
    ).toBe('Time in state')
    sort.vm.$emit('update:modelValue', 'waiting')
    expect(wrapper.emitted('sort')).toEqual([[{ key: 'waiting', descending: false }]])
    const waiting = ordered({ key: 'waiting', descending: false })
    const { direction } = await openOrdering(waiting)
    expect((direction.props('options') as ChoiceOption[]).map((option) => option.label)).toEqual([
      'Longest first',
      'Shortest first',
    ])
    direction.vm.$emit('update:modelValue', 'true')
    expect(waiting.emitted('sort')).toEqual([[{ key: 'waiting', descending: true }]])
  })

  it('names a list column’s order a header chose alongside the five', async () => {
    const wrapper = ordered({ key: 'title', descending: false })
    const { sort } = await openOrdering(wrapper)
    expect((sort.props('options') as ChoiceOption[]).map((option) => option.value)).toContain(
      'title',
    )
    expect(sort.props('modelValue')).toBe('title')
  })
})
