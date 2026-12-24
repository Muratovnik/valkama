/**
 * Conditions added on an open card. The oracle is the request: a person adds a condition where the
 * conditions stand, a line is a condition, the ones the item has keep their ids, a refused write
 * keeps what was typed, and nothing is offered where nothing can be written.
 */
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import InspectorConditionAdd from '@/widgets/work-item-inspector/components/InspectorConditionAdd.vue'

import { setWorkItemChecklist } from '@/shared/api/planningApi.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'

import { getButton, workItemFixture } from '../fixtures/workItem.ts'

vi.mock('@/shared/api/planningApi.ts', async (load) => ({
  ...(await load<typeof import('@/shared/api/planningApi.ts')>()),
  setWorkItemChecklist: vi.fn(),
}))

const HAD = '00000000-0000-4000-8000-000000000041'

function itemWith(...texts: string[]): WorkItem {
  const item = workItemFixture('Export the report', 7)
  item.checklist = texts.map((text, index) => ({
    id: index ? `00000000-0000-4000-8000-${String(100 + index).padStart(12, '0')}` : HAD,
    text,
    done: false,
    claimed_by: '',
    done_by: '',
    by_previous_holder: false,
  }))
  return item
}

function open(props: { item?: WorkItem; writable?: boolean } = {}) {
  const reread = vi.fn(() => Promise.resolve())
  const page = mount(InspectorConditionAdd, {
    props: { item: itemWith('The file opens'), writable: true, reread, ...props },
    global: { plugins: [createAppI18n('en')] },
    attachTo: document.body,
  })
  return { page, reread }
}

afterEach(() => {
  vi.mocked(setWorkItemChecklist).mockReset()
})

describe('a condition added on the card', () => {
  it('sends each line as a condition after the ones the item has, and gives the button back', async () => {
    vi.mocked(setWorkItemChecklist).mockResolvedValue(itemWith())
    const { page, reread } = open()
    await getButton(page, 'Add a condition').trigger('click')
    await flushPromises()
    const field = page.get('textarea')
    expect(document.activeElement).toBe(field.element)
    expect(getButton(page, 'Add a condition').attributes('disabled')).toBeDefined()
    await field.setValue('- The totals agree\n\n2. A phone shows it whole')
    await getButton(page, 'Add 2 conditions').trigger('submit')
    await flushPromises()
    expect(setWorkItemChecklist).toHaveBeenCalledExactlyOnceWith({
      id: itemWith().work_item_id,
      items: [{ id: HAD, text: 'The file opens' }, 'The totals agree', 'A phone shows it whole'],
      expected_revision: 7,
    })
    expect(reread).toHaveBeenCalledOnce()
    expect(page.find('textarea').exists()).toBe(false)
    expect(document.activeElement).toBe(getButton(page, 'Add a condition').element)
    page.unmount()
  })

  it('keeps what was typed when the write is refused, with the reason under it', async () => {
    vi.mocked(setWorkItemChecklist).mockRejectedValue(new Error('offline'))
    const { page } = open()
    await getButton(page, 'Add a condition').trigger('click')
    await page.get('textarea').setValue('The totals agree')
    await page.get('textarea').trigger('keydown', { key: 'Enter', ctrlKey: true })
    await flushPromises()
    expect(setWorkItemChecklist).toHaveBeenCalledOnce()
    expect((page.get('textarea').element as HTMLTextAreaElement).value).toBe('The totals agree')
    expect(page.get('textarea').attributes('aria-invalid')).toBe('true')
    page.unmount()
  })

  it('asks before typed conditions are dropped, and closes an empty field at once', async () => {
    const { page } = open()
    await getButton(page, 'Add a condition').trigger('click')
    await page.get('textarea').trigger('keydown', { key: 'Escape' })
    expect(page.find('textarea').exists()).toBe(false)
    await getButton(page, 'Add a condition').trigger('click')
    await page.get('textarea').setValue('The totals agree')
    await page.get('textarea').trigger('keydown', { key: 'Escape' })
    expect(page.text()).toContain('Unsaved changes will be lost: new conditions.')
    await getButton(page, 'Discard').trigger('click')
    expect(page.find('textarea').exists()).toBe(false)
    expect(setWorkItemChecklist).not.toHaveBeenCalled()
    page.unmount()
  })

  it('takes no more than the item has room for, and says how many to take out', async () => {
    const { page } = open({
      item: itemWith(...Array.from({ length: 99 }, (_, index) => `Condition ${index}`)),
    })
    await getButton(page, 'Add a condition').trigger('click')
    await page.get('textarea').setValue('One more\nAnd another')
    expect(page.text()).toContain('take 1 out')
    expect(getButton(page, 'Add 2 conditions').attributes('disabled')).toBeDefined()
    page.unmount()
  })

  it('offers nothing where nothing can be written, and stands disabled while a write goes on', async () => {
    const closed = open({ writable: false })
    expect(closed.page.findAll('button')).toHaveLength(0)
    closed.page.unmount()
    const { page } = open()
    await page.setProps({ writable: false })
    expect(getButton(page, 'Add a condition').attributes('disabled')).toBeDefined()
    page.unmount()
  })
})
