/**
 * The window a card puts work off in: it sends nothing until when it comes back and why it waits are
 * said, sends what was chosen, what is done then among it, and keeps itself open on a refusal.
 */
import { flushPromises } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import DeferDialog from '@/features/work-item-closing/DeferDialog.vue'

import UntilChoice from '@/entities/work-item/components/UntilChoice.vue'

import { deferWorkItem } from '@/shared/api/planningClosingApi.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'

import { workItemFixture } from '../fixtures/workItem.ts'
import { mountOf, press, refused, submitButton } from '../support/closingDialogs.ts'

vi.mock('@/shared/api/planningClosingApi.ts', () => ({ deferWorkItem: vi.fn() }))
vi.mock('@/shared/api/planningGlobalSearchApi.ts', () => ({
  searchGlobalPlanningWorkItems: vi.fn(),
}))

beforeEach(() => vi.resetAllMocks())

const defer = (would?: WorkItem['if_put_off']) =>
  mountOf(DeferDialog, {
    item: { ...workItemFixture('Tray', 1), ...(would && { if_put_off: would }) },
    scope: { own: 'QA-320', space: undefined },
  })

describe('putting work off', () => {
  it('checks the day again at submission before the next clock tick', async () => {
    vi.useFakeTimers()
    // The server reads a day as its midnight in UTC, whatever the reader's own clock says.
    vi.setSystemTime(new Date('2030-12-31T23:59:59Z'))
    const wrapper = defer()
    try {
      await wrapper.get('input[type="date"]').setValue('2031-01-01')
      await wrapper.get('.defer-reason textarea, .defer-reason input').setValue('Waiting')
      expect(submitButton(wrapper).attributes('disabled')).toBeUndefined()
      vi.setSystemTime(new Date('2031-01-01T00:00:01Z'))
      await press(wrapper)
      expect(deferWorkItem).not.toHaveBeenCalled()
      expect(submitButton(wrapper).attributes('disabled')).toBeDefined()
    } finally {
      wrapper.unmount()
      vi.useRealTimers()
    }
  })

  it('sends nothing until a day or a card and a reason are both said', async () => {
    const wrapper = defer()
    expect(submitButton(wrapper).attributes('disabled')).toBeDefined()
    await wrapper.get('input[type="date"]').setValue('2099-01-02')
    expect(submitButton(wrapper).attributes('disabled')).toBeDefined()
    expect(wrapper.get('.until-reason').text()).toContain('Say why it waits')
    await press(wrapper)
    expect(deferWorkItem).not.toHaveBeenCalled()
  })

  it('puts it off until a day, with why it waits', async () => {
    vi.mocked(deferWorkItem).mockResolvedValue()
    const wrapper = defer()
    await wrapper.get('input[type="date"]').setValue('2099-01-02')
    await wrapper.get('.defer-reason textarea, .defer-reason input').setValue(' After the release ')
    await wrapper.setProps({ open: false } as never)
    await wrapper.setProps({ open: true } as never)
    expect(submitButton(wrapper).attributes('disabled')).toBeUndefined()
    await press(wrapper)
    await flushPromises()
    expect(deferWorkItem).toHaveBeenCalledWith({
      id: 'QA-320',
      until: '2099-01-02',
      reason: 'After the release',
      then: 'work',
    })
    expect(wrapper.emitted('done')).toHaveLength(1)
  })

  it('asks first when that is chosen, and goes back to the usual choice once it is put off', async () => {
    vi.mocked(deferWorkItem).mockResolvedValue()
    const wrapper = defer()
    const say = async () => {
      await wrapper.get('input[type="date"]').setValue('2099-01-02')
      await wrapper.get('.defer-reason textarea, .defer-reason input').setValue('Their word')
    }
    const radios = () => wrapper.findAll('[role="radio"]')
    expect(radios().map((radio) => [radio.text(), radio.attributes('aria-checked')])).toEqual([
      ['Back to work', 'true'],
      ['Ask me', 'false'],
    ])
    await say()
    await radios()[1]?.trigger('click')
    await press(wrapper)
    await flushPromises()
    expect(deferWorkItem).toHaveBeenLastCalledWith({
      id: 'QA-320',
      until: '2099-01-02',
      reason: 'Their word',
      then: 'ask',
    })
    await say()
    await press(wrapper)
    await flushPromises()
    expect(deferWorkItem).toHaveBeenLastCalledWith(expect.objectContaining({ then: 'work' }))
  })

  it('says what the server says will happen, and leaves no choice where the owner is asked anyway', async () => {
    vi.mocked(deferWorkItem).mockResolvedValue()
    for (const [would, words, then] of [
      ['triage', ['Back to triage', 'Ask me'], 'work'],
      ['question', ['Ask me'], 'ask'],
    ] as const) {
      const wrapper = defer(would)
      const radios = wrapper.findAll('[role="radio"]')
      expect(radios.map((radio) => radio.text())).toEqual(words)
      expect(radios[0]?.attributes('aria-checked')).toBe('true')
      await wrapper.get('input[type="date"]').setValue('2099-01-02')
      await wrapper.get('.defer-reason textarea, .defer-reason input').setValue('Later')
      await press(wrapper)
      await flushPromises()
      expect(deferWorkItem).toHaveBeenLastCalledWith(expect.objectContaining({ then }))
    }
  })

  it('puts it off until a card closes, and keeps the window on a refusal', async () => {
    vi.mocked(deferWorkItem).mockRejectedValue(await refused('QA-7 is closed'))
    const wrapper = defer()
    wrapper.getComponent(UntilChoice).vm.$emit('update:value', 'QA-7')
    await wrapper.get('.defer-reason textarea, .defer-reason input').setValue('Waits on the API')
    await press(wrapper)
    await flushPromises()
    expect(deferWorkItem).toHaveBeenCalledWith({
      id: 'QA-320',
      until: 'QA-7',
      reason: 'Waits on the API',
      then: 'work',
    })
    expect(wrapper.emitted('done')).toBeUndefined()
    // The refusal stands in the reason's room, right under why it waits.
    expect(wrapper.get('.until-refusal').attributes('role')).toBe('alert')
    expect(wrapper.get('.until-refusal').text()).toBe('The service refused this action')
    expect(wrapper.get('[data-part="failure-answer"]').text()).toContain('QA-7 is closed')
  })

  it('puts it off until new comments, or a day or new comments, whichever comes first', async () => {
    vi.mocked(deferWorkItem).mockResolvedValue()
    const wrapper = defer()
    const count = wrapper.get('input[type="number"]')
    await count.setValue('3')
    expect(wrapper.find('[data-until="either"]').exists()).toBe(false)
    await wrapper.get('input[type="date"]').setValue('2099-01-02')
    expect(wrapper.get('[data-until="either"]').text()).toBe(
      'It comes back on the day or the comments, whichever comes first.',
    )
    await wrapper.get('.defer-reason textarea, .defer-reason input').setValue('Waits for word')
    await press(wrapper)
    await flushPromises()
    expect(deferWorkItem).toHaveBeenLastCalledWith({
      id: 'QA-320',
      until: '2099-01-02 or 3 comments',
      reason: 'Waits for word',
      then: 'work',
    })
    await wrapper.get('input[type="date"]').setValue('2099-01-02')
    await wrapper.get('.defer-reason textarea, .defer-reason input').setValue('Waits for word')
    // The day taken away leaves the count; one comment is said as one.
    await wrapper.get('input[type="date"]').setValue('')
    await count.setValue('1')
    await press(wrapper)
    await flushPromises()
    expect(deferWorkItem).toHaveBeenLastCalledWith({
      id: 'QA-320',
      until: '1 comment',
      reason: 'Waits for word',
      then: 'work',
    })
  })

  it('takes a card in place of a day and a count, and a day or a count in place of a card', async () => {
    const wrapper = defer()
    await wrapper.get('input[type="date"]').setValue('2099-01-02')
    await wrapper.get('input[type="number"]').setValue('2')
    const choice = wrapper.getComponent(UntilChoice)
    choice.vm.$emit('update:value', 'QA-7')
    await flushPromises()
    expect(choice.props('value')).toBe('QA-7')
    expect((wrapper.get('input[type="date"]').element as HTMLInputElement).value).toBe('')
    expect((wrapper.get('input[type="number"]').element as HTMLInputElement).value).toBe('')
    await wrapper.get('input[type="number"]').setValue('4')
    expect(choice.props('value')).toBe('4 comments')
  })

  it.each([
    ['0', 'Count from 1 to 999 new comments.'],
    ['1000', 'Count from 1 to 999 new comments.'],
    ['2.5', 'Count from 1 to 999 new comments.'],
  ])('sends nothing for %s new comments', async (typed, says) => {
    const wrapper = defer()
    await wrapper.get('input[type="number"]').setValue(typed)
    await wrapper.get('.defer-reason textarea, .defer-reason input').setValue('Waits for word')
    expect(submitButton(wrapper).attributes('disabled')).toBeDefined()
    expect(wrapper.text()).toContain(says)
    await press(wrapper)
    expect(deferWorkItem).not.toHaveBeenCalled()
  })
})
