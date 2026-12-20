import { defineComponent } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import GlobalWorkFinder from '@/features/global-find/GlobalWorkFinder.vue'

import { searchGlobalPlanningWorkItems } from '@/shared/api/planningGlobalSearchApi.ts'
import { planningWorkItemRef } from '@/shared/api/platformPlanningRefs.ts'
import { parsePlatformRoute } from '@/shared/api/platformRoute.ts'
import OverlayHost from '@/shared/ui/OverlayHost.vue'

import { inAnotherStore } from '../support/anotherStore.ts'
import { finderMatch, finderResponse, finderTarget } from '../support/globalFinder.ts'
import { setupFinder } from '../support/mountFinder.ts'
import { present } from '../support/present.ts'

vi.mock('@/shared/api/planningGlobalSearchApi.ts', () => ({
  searchGlobalPlanningWorkItems: vi.fn(),
}))
const { finder, search, wrappers, i18n } = setupFinder()

describe('task finder commands', () => {
  it.each(['Enter', 'Actions'])(
    'forgets a pointer target when the highlight leaves before %s',
    async (method) => {
      const response = finderResponse()
      const first = present(response.items[0], 'first result')
      response.items.push(finderMatch(8))
      vi.mocked(searchGlobalPlanningWorkItems).mockResolvedValue(response)
      const wrapper = finder()
      await search(wrapper)
      const row = present(wrapper.findAll('[role="option"]')[1], 'second result')
      await row.trigger('pointermove', { pointerType: 'mouse' })
      expect(row.attributes('data-highlighted')).toBeDefined()
      await wrapper.get('.command-list').trigger('pointerleave', { pointerType: 'mouse' })
      expect(row.attributes('data-highlighted')).toBeUndefined()
      const field = wrapper.get('[role="combobox"]')
      if (method === 'Enter') {
        await field.trigger('keydown', { key: 'Enter' })
        expect(wrapper.emitted('select')).toEqual([[first.target]])
      } else {
        await wrapper.get('[role="radio"]:last-child').trigger('click')
        await field.setValue('>open')
        expect(wrapper.get('[role="option"]').text()).not.toContain('TASK-8')
        expect(wrapper.get('[role="option"]').attributes('aria-disabled')).toBe('true')
      }
    },
  )

  it('keeps command filtering local and gates creation on the current writable board', async () => {
    const wrapper = finder()
    const field = wrapper.get('[role="combobox"]')
    await field.setValue('>create')
    await vi.advanceTimersByTimeAsync(300)
    const disabled = wrapper.get('[role="option"]')
    expect(disabled.attributes('aria-disabled')).toBe('true')
    expect(disabled.text()).toContain('Open a writable board')
    await field.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('create')).toBeUndefined()
    await wrapper.setProps({ createPlace: 'Engineering · Delivery' })
    expect(wrapper.get('[role="option"]').text()).toContain('Engineering · Delivery')
    await field.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('create')).toEqual([[]])
    await wrapper.setProps({
      modules: [{ module_id: 'analytics', title_key: 'platform.modules.analytics' }],
    })
    await field.setValue('>analytics')
    await field.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('navigate')).toEqual([['analytics']])
    expect(searchGlobalPlanningWorkItems).not.toHaveBeenCalled()
  })

  it.each(['keyboard', 'pointer'] as const)(
    'uses the result highlighted by %s for actions',
    async (method) => {
      const response = finderResponse()
      const first = present(response.items[0], 'search result')
      const second = { ...first.target, reference: 'TASK-8' }
      response.items.push({
        item: {
          ...first.item,
          reference: 'TASK-8',
          work_item_id: '55555555-5555-4555-8555-555555555555',
        },
        target: second,
      })
      vi.mocked(searchGlobalPlanningWorkItems).mockResolvedValue(response)
      const wrapper = finder()
      await search(wrapper)
      const field = wrapper.get('[role="combobox"]')
      if (method === 'keyboard') await field.trigger('keydown', { key: 'End' })
      else {
        const option = present(wrapper.findAll('[role="option"]')[1], 'second search result')
        await option.trigger('pointermove', { pointerType: 'mouse' })
      }
      await wrapper.get('[role="radio"]:last-child').trigger('click')
      await field.setValue('>open')
      expect(wrapper.get('[role="option"]').text()).toContain('TASK-8')
      await field.trigger('keydown', { key: 'Enter' })
      expect(wrapper.emitted('select')).toEqual([[second]])
      await wrapper.findAll('[role="radio"]')[0]?.trigger('click')
      expect((field.element as HTMLInputElement).value).toBe('needle')
      await wrapper.get('[role="radio"]:last-child').trigger('click')
      expect((field.element as HTMLInputElement).value).toBe('>open')
    },
  )

  it('does not make the automatically highlighted first result a command target', async () => {
    vi.mocked(searchGlobalPlanningWorkItems).mockResolvedValue(finderResponse())
    const wrapper = finder()
    await search(wrapper)
    expect(wrapper.findAll('[role="option"]')).toHaveLength(1)
    const field = wrapper.get('[role="combobox"]')
    await field.setValue('>open')
    expect(wrapper.get('[role="option"]').attributes('aria-disabled')).toBe('true')
    await field.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('select')).toBeUndefined()
  })

  it.each(['keyboard', 'pointer'] as const)(
    'does not reuse the previous %s target after the finder reopens',
    async (method) => {
      const response = finderResponse()
      response.items.push(finderMatch(8))
      vi.mocked(searchGlobalPlanningWorkItems).mockResolvedValue(response)
      const wrapper = finder()
      await search(wrapper)
      if (method === 'keyboard')
        await wrapper.get('[role="combobox"]').trigger('keydown', { key: 'End' })
      else
        await present(wrapper.findAll('[role="option"]')[1], 'second result').trigger(
          'pointermove',
          { pointerType: 'mouse' },
        )
      expect(wrapper.get('[role="option"][data-highlighted]').text()).toContain('TASK-8')
      await wrapper.setProps({ open: false })
      await wrapper.setProps({ open: true })
      await vi.advanceTimersByTimeAsync(251)
      await flushPromises()
      expect(wrapper.get('[role="option"][data-highlighted]').text()).toContain('TASK-7')
      await wrapper.get('[role="radio"]:last-child').trigger('click')
      const field = wrapper.get('[role="combobox"]')
      await field.setValue('>open')
      expect(wrapper.get('[role="option"]').attributes('aria-disabled')).toBe('true')
      expect(wrapper.get('[role="option"]').text()).not.toContain('TASK-8')
      await field.trigger('keydown', { key: 'Enter' })
      expect(wrapper.emitted('select')).toBeUndefined()
    },
  )

  it('uses the explicitly aimed key after more results arrive', async () => {
    const response = finderResponse()
    const second = finderMatch(8)
    vi.mocked(searchGlobalPlanningWorkItems)
      .mockResolvedValueOnce({
        ...response,
        items: [...response.items, second],
        has_more: true,
        next_cursor: 'first',
      })
      .mockResolvedValueOnce({ ...response, items: [finderMatch(9)], next_cursor: null })
    const wrapper = finder()
    await search(wrapper)
    const field = wrapper.get('[role="combobox"]')
    await field.trigger('keydown', { key: 'End' })
    await wrapper.get('button.finder-more').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('[role="option"]')).toHaveLength(3)
    expect(wrapper.get('[role="option"][data-highlighted]').text()).toContain('TASK-8')
    await wrapper.get('[role="radio"]:last-child').trigger('click')
    await field.setValue('>open')
    expect(wrapper.get('[role="option"]').text()).toContain('TASK-8')
    await field.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('select')).toEqual([[second.target]])
  })

  it('does not aim at a result when End is pressed on the mode switch', async () => {
    vi.mocked(searchGlobalPlanningWorkItems).mockResolvedValue(finderResponse())
    const wrapper = finder()
    await search(wrapper)
    const tasks = wrapper.get<HTMLButtonElement>('[role="radio"]:first-child')
    tasks.element.focus()
    await tasks.trigger('keydown', { key: 'End' })
    const field = wrapper.get('[role="combobox"]')
    await field.setValue('>open')
    expect(wrapper.get('[role="option"]').attributes('aria-disabled')).toBe('true')
    expect(wrapper.get('[role="option"]').text()).toContain('Find or open a task')
  })

  it('copies the selected store even when two hits have the same number', async () => {
    const response = finderResponse()
    const first = present(response.items[0], 'search result')
    const second = inAnotherStore(first.target)
    response.items.push({ ...first, target: second })
    vi.mocked(searchGlobalPlanningWorkItems).mockResolvedValue(response)
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    try {
      const wrapper = finder()
      await search(wrapper)
      const options = wrapper.findAll('[role="option"]')
      expect(options).toHaveLength(2)
      expect(options[0]?.text()).toContain('TASK · 111111…')
      expect(options[1]?.text()).toContain('TASK · 666666…')
      const field = wrapper.get('[role="combobox"]')
      await field.trigger('keydown', { key: 'End' })
      await field.setValue('>copy')
      expect(wrapper.get('[role="option"]').text()).toContain('TASK · 666666…')
      await field.trigger('keydown', { key: 'Enter' })
      await flushPromises()
      expect(write).toHaveBeenCalledTimes(1)
      const url = new URL(present(write.mock.calls[0]?.[0], 'copied URL'))
      expect(url.origin).toBe(location.origin)
      const route = parsePlatformRoute(url)
      expect(route.module_id).toBe('planning')
      expect(route.scope).toEqual({ kind: 'space', space_ref: second.space_ref })
      expect(planningWorkItemRef(route.entity)).toEqual({
        space_ref: second.space_ref,
        reference: 'TASK-7',
      })
    } finally {
      write.mockRestore()
    }
  })

  it('offers the resolved open card only when no search was asked for', async () => {
    vi.mocked(searchGlobalPlanningWorkItems).mockResolvedValue(finderResponse())
    const wrapper = finder()
    await wrapper.setProps({ current: finderTarget() })
    const field = wrapper.get('[role="combobox"]')
    await field.setValue('>copy')
    expect(wrapper.get('[role="option"]').text()).toContain('TASK-7')
    expect(wrapper.get('[role="option"]').attributes('aria-disabled')).not.toBe('true')
    await search(wrapper, 'TASK-999')
    await field.setValue('>copy')
    expect(wrapper.get('[role="option"]').attributes('aria-disabled')).toBe('true')
    expect(wrapper.get('[role="option"]').text()).toContain('Find or open a task')
    await wrapper.setProps({ open: false })
    await wrapper.setProps({ open: true })
    expect((field.element as HTMLInputElement).isConnected).toBe(false)
    expect((wrapper.get('[role="combobox"]').element as HTMLInputElement).value).toBe('TASK-999')
  })

  it('closes only the command layer on Escape and restores drawer focus', async () => {
    const Host = defineComponent({
      components: { GlobalWorkFinder, OverlayHost },
      data: () => ({ finderOpen: false }),
      template:
        '<OverlayHost :open="true" layer="drawer" variant="drawer" title="Task drawer"><button id="drawer-launch" @click="finderOpen = true">Find</button></OverlayHost><GlobalWorkFinder :open="finderOpen" @close="finderOpen = false"/>',
    })
    const wrapper = mount(Host, { attachTo: document.body, global: { plugins: [i18n()] } })
    wrappers.push(wrapper)
    await flushPromises()
    const trigger = present(
      document.querySelector<HTMLButtonElement>('#drawer-launch'),
      'drawer trigger',
    )
    expect(document.activeElement).toBe(trigger)
    trigger.click()
    await flushPromises()
    await vi.advanceTimersByTimeAsync(2)
    const input = present(
      document.querySelector<HTMLInputElement>('[role="combobox"]'),
      'finder input',
    )
    expect(document.activeElement).toBe(input)
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await flushPromises()
    await vi.advanceTimersByTimeAsync(2)
    expect(document.activeElement).toBe(trigger)
    const drawer = present(document.querySelector('[role="dialog"]'), 'drawer dialog')
    expect(drawer.contains(trigger)).toBe(true)
    const labelId = present(drawer.getAttribute('aria-labelledby'), 'drawer title id')
    expect(document.querySelector(`[id="${labelId}"]`)?.textContent).toBe('Task drawer')
  })
})
