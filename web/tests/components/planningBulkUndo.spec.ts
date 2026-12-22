/**
 * The return of a whole bulk pass, from the strip that outlives the pass's window: what the
 * pass set goes back, what somebody changed since stays, and each task left says why. The
 * space's tasks are held by a stand-in for the server that keeps revisions as it does.
 */
import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import PlanningBulkEdit from '@/pages/planning/PlanningBulkEdit.vue'
import PlanningBulkUndo from '@/pages/planning/PlanningBulkUndo.vue'

import { fetchWorkItem, updateReviewedFields } from '@/shared/api/planningApi.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import { createAppI18n, messages } from '@/shared/i18n/index.ts'
import ChoiceSelect from '@/shared/ui/ChoiceSelect.vue'

import { getButton, workItemFixture } from '../fixtures/workItem.ts'
import { typeLabel } from '../support/bulkLabels.ts'

vi.mock('@/shared/api/planningApi.ts', async (load) => ({
  ...(await load<typeof import('@/shared/api/planningApi.ts')>()),
  updateReviewedFields: vi.fn(),
  fetchWorkItem: vi.fn(),
}))

const space = { space_key: 'QA', data_scope_id: '11111111-1111-4111-8111-111111111111' }
const store = new Map<string, WorkItem>()
/** The task as it stands, by its reference. */
function task(reference: string): WorkItem {
  const found = [...store.values()].find((item) => item.reference === reference)
  if (!found) throw Object.assign(new Error('HTTP 404'), { status: 404 })
  return found
}
/** Somebody else's edit of a task. */
function edited(reference: string, fields: Partial<WorkItem>) {
  const item = task(reference)
  store.set(item.work_item_id, { ...item, ...fields, revision: item.revision + 1 })
}

beforeEach(() => {
  localStorage.clear()
  store.clear()
  for (let number = 1; number <= 5; number++) {
    const item = {
      ...workItemFixture(`Task ${number}`, 2),
      reference: `QA-${number}`,
      work_item_id: `task-${number}`,
      labels: number === 5 ? ['old', 'urgent'] : ['old'],
      priority: 'low' as const,
    }
    store.set(item.work_item_id, item)
  }
  vi.mocked(fetchWorkItem)
    .mockReset()
    .mockImplementation(async (reference) => task(reference))
  vi.mocked(updateReviewedFields)
    .mockReset()
    .mockImplementation(async (id, revision, edit) => {
      const item = store.get(id)
      if (item?.revision !== revision) throw new Error('Stale write')
      const labels = item.labels.filter((label) => !edit.labels_remove?.includes(label))
      const after = {
        ...item,
        labels: [...labels, ...(edit.labels_add ?? [])],
        priority: (edit.priority ?? item.priority) as WorkItem['priority'],
        revision: revision + 1,
      }
      store.set(id, after)
      return after
    })
})
afterEach(() => vi.useRealTimers())

const global = () => ({
  plugins: [createAppI18n('en') as ReturnType<typeof createI18n>],
  stubs: { teleport: true },
})
const strip = () =>
  mount(PlanningBulkUndo, { props: { space }, global: global(), attachTo: document.body })

const MISTAKEN = Array.from({ length: 5 }, () => 'old,urgent:high')
/** The label «urgent» and the high priority put on all five by mistake, its window then closed. */
async function passOverFive(label = 'urgent') {
  const wrapper = mount(PlanningBulkEdit, {
    props: { space, items: [...store.values()] },
    global: global(),
    attachTo: document.body,
  })
  await getButton(wrapper, 'Replace with open matches (5)').trigger('click')
  await getButton(wrapper, 'Choose action (5)').trigger('click')
  await typeLabel(wrapper, label)
  wrapper.getComponent(ChoiceSelect).vm.$emit('update:modelValue', 'high')
  await getButton(wrapper, 'Preview (5)').trigger('click')
  await flushPromises()
  await getButton(wrapper, 'Apply (5)').trigger('click')
  await flushPromises()
  wrapper.unmount()
}
const fields = () => [...store.values()].map((item) => `${item.labels.join(',')}:${item.priority}`)
const press = async (wrapper: VueWrapper, name: string) => {
  await getButton(wrapper, name).trigger('click')
  await flushPromises()
}

it('returns a mistaken pass over five tasks in one press after its window has closed', async () => {
  const before = fields()
  await passOverFive()
  expect(fields()).toEqual(MISTAKEN)
  const wrapper = strip()
  try {
    await flushPromises()
    expect(wrapper.text()).toContain('The bulk edit changed 5 tasks.')
    await press(wrapper, 'Undo all (5)')
    expect(fields()).toEqual(before)
    expect(wrapper.get('[role=status]').text()).toBe('Undone: 5 of 5')
    // Nothing is left to return, so closing leaves no strip.
    await press(wrapper, 'Close')
    expect(wrapper.find('section').exists()).toBe(false)
  } finally {
    wrapper.unmount()
  }
})

it('keeps what somebody changed since and names each task left with the reason', async () => {
  await passOverFive()
  edited('QA-1', { priority: 'medium' })
  edited('QA-2', { labels: ['old', 'urgent', 'theirs'], title: 'Renamed since' })
  store.delete('task-3')
  const wrapper = strip()
  try {
    await flushPromises()
    vi.mocked(fetchWorkItem).mockImplementation(async (reference) => {
      if (reference === 'QA-4') throw new Error('Connection lost')
      return task(reference)
    })
    await press(wrapper, 'Undo all (5)')
    expect(fields()).toEqual(['old:medium', 'old,theirs:low', 'old,urgent:high', 'old,urgent:low'])
    expect(task('QA-2').title).toBe('Renamed since')
    expect(wrapper.get('[role=status]').text()).toContain('Undone: 2 of 5')
    const left = wrapper.findAll('li').map((row) => row.text())
    expect(left).toHaveLength(3)
    expect(left[0]).toContain('QA-1')
    expect(left[0]).toContain('It stays “Medium”.')
    expect(left[1]).toContain('no longer available')
    expect(left[2]).toContain('Could not confirm the undo.')
    // Only the task without an answer is asked again.
    vi.mocked(fetchWorkItem).mockImplementation(async (reference) => task(reference))
    await press(wrapper, 'Try again (1)')
    expect(fields()).toEqual(['old:medium', 'old,theirs:low', 'old:low', 'old,urgent:low'])
    expect(wrapper.get('[role=status]').text()).toContain('Undone: 3 of 5')
  } finally {
    wrapper.unmount()
  }
})

it('returns the last of two passes and leaves the first as it stands', async () => {
  await passOverFive()
  const between = fields()
  await passOverFive('second')
  expect(fields()).not.toEqual(between)
  const wrapper = strip()
  try {
    await flushPromises()
    await press(wrapper, 'Undo all (5)')
    expect(fields()).toEqual(between)
  } finally {
    wrapper.unmount()
  }
})

it('returns a write whose answer was lost and leaves alone one that never landed', async () => {
  const write = vi.mocked(updateReviewedFields).getMockImplementation()
  if (!write) throw new Error('No server')
  vi.mocked(updateReviewedFields).mockImplementation(async (id, revision, edit) => {
    if (id !== 'task-2') await write(id, revision, edit)
    throw new Error('Connection lost')
  })
  const before = fields()
  await passOverFive()
  vi.mocked(updateReviewedFields).mockImplementation(write)
  const wrapper = strip()
  try {
    await flushPromises()
    await press(wrapper, 'Undo all (5)')
    expect(fields()).toEqual(before)
    expect(task('QA-1').revision).toBe(4)
    expect(task('QA-2').revision).toBe(2)
  } finally {
    wrapper.unmount()
  }
})

it('offers the return for a day or until it is put away', async () => {
  const before = Date.now()
  await passOverFive()
  const after = Date.now()
  const day = 24 * 60 * 60 * 1000
  vi.useFakeTimers({ now: before + day - 1000, toFake: ['Date'] })
  const early = strip()
  await flushPromises()
  expect(early.find('section').exists()).toBe(true)
  early.unmount()
  await flushPromises()
  vi.setSystemTime(after + day + 1000)
  const late = strip()
  await flushPromises()
  expect(late.find('section').exists()).toBe(false)
  late.unmount()

  vi.setSystemTime(after)
  const wrapper = strip()
  try {
    await flushPromises()
    await wrapper
      .get(`button[aria-label="${messages.en.workItem.bulk.undoDismiss}"]`)
      .trigger('click')
    expect(wrapper.find('section').exists()).toBe(false)
    expect(fields()).toEqual(MISTAKEN)
  } finally {
    wrapper.unmount()
  }
})
