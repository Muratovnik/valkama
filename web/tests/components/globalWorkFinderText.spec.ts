/**
 * The finder opened on text another search hands it: the board filter's last row,
 * «Search for "…" in all projects». The search is for that text at once, and the
 * text then stays as a typed one does. And the text a match is shown in, printed as words.
 */
import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'

import GlobalWorkFinder from '@/features/global-find/GlobalWorkFinder.vue'

import { searchGlobalPlanningWorkItems } from '@/shared/api/planningGlobalSearchApi.ts'
import { messages } from '@/shared/i18n/index.ts'

import { finderResponse } from '../support/globalFinder.ts'
import { setupFinder } from '../support/mountFinder.ts'
import { present } from '../support/present.ts'

vi.mock('@/shared/api/planningGlobalSearchApi.ts', () => ({
  searchGlobalPlanningWorkItems: vi.fn(),
}))
const { finder, search } = setupFinder()

afterEach(() => {
  vi.useRealTimers()
})

it('opens on the text another search hands it, and keeps it like one typed', async () => {
  vi.useFakeTimers()
  vi.mocked(searchGlobalPlanningWorkItems).mockResolvedValue(finderResponse('login form'))
  const wrapper = mount(GlobalWorkFinder, {
    props: { open: false },
    attachTo: document.body,
    global: {
      plugins: [createI18n({ legacy: false, locale: 'en', messages })],
      stubs: { teleport: true },
    },
  })
  const field = () => wrapper.get('[role="combobox"]').element as HTMLInputElement

  await wrapper.setProps({ open: true, text: 'login form' })
  await vi.advanceTimersByTimeAsync(251)
  await flushPromises()
  expect(field().value).toBe('login form')
  expect(vi.mocked(searchGlobalPlanningWorkItems).mock.calls.map(([query]) => query)).toEqual([
    'login form',
  ])
  expect(wrapper.findAll('[role="option"]')).not.toHaveLength(0)

  // Changed by hand, then opened again with no text handed over: it is on the search it was left on.
  await wrapper.get('[role="combobox"]').setValue('login')
  await wrapper.setProps({ open: false, text: '' })
  await wrapper.setProps({ open: true })
  expect(field().value).toBe('login')
  wrapper.unmount()
})

it('keeps handed-over command prefixes literal, including after Actions and reopen', async () => {
  vi.mocked(searchGlobalPlanningWorkItems).mockResolvedValue(finderResponse('>abc'))
  const wrapper = finder()
  await wrapper.setProps({ text: '>abc' })
  await vi.advanceTimersByTimeAsync(251)
  await flushPromises()
  expect(searchGlobalPlanningWorkItems).toHaveBeenLastCalledWith(
    '>abc',
    expect.any(AbortSignal),
    50,
    'start',
  )
  const field = wrapper.get<HTMLInputElement>('[role="combobox"]')
  expect(field.attributes('aria-label')).toBe('Search by task reference or contents')
  expect(wrapper.get('[role="radio"]:first-child').attributes('aria-checked')).toBe('true')
  await field.setValue('>abcd')
  await vi.advanceTimersByTimeAsync(251)
  expect(searchGlobalPlanningWorkItems).toHaveBeenLastCalledWith(
    '>abcd',
    expect.any(AbortSignal),
    50,
    'start',
  )
  await wrapper.get('[role="radio"]:last-child').trigger('click')
  expect(field.attributes('aria-label')).toBe('Filter actions')
  await wrapper.get('[role="radio"]:first-child').trigger('click')
  expect(field.element.value).toBe('>abcd')
  expect(field.attributes('aria-label')).toBe('Search by task reference or contents')
  await wrapper.setProps({ open: false, text: '' })
  await wrapper.setProps({ open: true })
  await vi.advanceTimersByTimeAsync(251)
  expect(searchGlobalPlanningWorkItems).toHaveBeenLastCalledWith(
    '>abcd',
    expect.any(AbortSignal),
    50,
    'start',
  )
  await wrapper.get('[role="combobox"]').setValue('')
  await wrapper.get('[role="combobox"]').setValue('>create')
  expect(wrapper.get('[role="combobox"]').attributes('aria-label')).toBe('Filter actions')
})

it.each(['x', '🌲'])(
  'retains a long %s query and explains its limit before any request',
  async (character) => {
    const query = character.repeat(201)
    const wrapper = finder()
    await wrapper.setProps({ text: query })
    await vi.advanceTimersByTimeAsync(251)
    await flushPromises()
    const field = wrapper.get<HTMLInputElement>('[role="combobox"]')
    expect(field.element.value).toBe(query)
    expect(field.attributes('aria-invalid')).toBe('true')
    expect(wrapper.get('[role="status"]').text()).toContain('201 characters. Shorten it to 200')
    expect(field.attributes('aria-describedby')).toBe(
      wrapper.get('[role="status"]').attributes('id'),
    )
    expect(wrapper.find('button.finder-retry').exists()).toBe(false)
    expect(searchGlobalPlanningWorkItems).not.toHaveBeenCalled()
    vi.mocked(searchGlobalPlanningWorkItems).mockResolvedValue(
      finderResponse(character.repeat(200)),
    )
    await search(wrapper, character.repeat(200))
    expect(field.attributes('aria-invalid')).toBeUndefined()
    expect(searchGlobalPlanningWorkItems).toHaveBeenCalledTimes(1)
    expect(vi.mocked(searchGlobalPlanningWorkItems).mock.calls[0]?.[0]).toBe(character.repeat(200))
  },
)

it('prints an excerpt as words, whichever half of its markup the cut left', async () => {
  const response = finderResponse('needle')
  const entry = present(response.items[0], 'search result')
  entry.item.match = {
    source: 'description',
    before: '…te` and **the ',
    hit: 'needle',
    after: '** of [the notes](docs/notes.md), then `npm te…',
  }
  vi.mocked(searchGlobalPlanningWorkItems).mockResolvedValue(response)
  const wrapper = finder()
  await search(wrapper)
  const context = wrapper.get('[role="option"] .finder-context').text()
  expect(context).toContain('…te and the needle of the notes, then npm te…')
})
