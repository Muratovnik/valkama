import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import InspectorMemory from '@/widgets/work-item-inspector/components/InspectorMemory.vue'

import { fetchMemoryProviders, searchMemory } from '@/shared/api/memoryApi.ts'
import type { MemoryProviders, MemorySearch } from '@/shared/api/memoryApi.ts'
import { parsePlatformRoute } from '@/shared/api/platformRoute.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'

import { memoryProviders, memorySearch } from '../browser/memoryFixtures.ts'
import { projectId, workItem } from '../browser/planningFixtures.ts'
import { deferred } from '../fixtures/workItem.ts'

vi.mock('@/shared/api/memoryApi.ts', () => ({
  fetchMemoryProviders: vi.fn(),
  searchMemory: vi.fn(),
}))

function mountMemory(item = workItem) {
  return mount(InspectorMemory, {
    props: { item, projectId, writable: true },
    global: { plugins: [createAppI18n('en')] },
  })
}

describe('InspectorMemory source identity', () => {
  beforeEach(() => {
    vi.mocked(fetchMemoryProviders)
      .mockReset()
      .mockResolvedValue(memoryProviders as MemoryProviders)
    vi.mocked(searchMemory)
      .mockReset()
      .mockResolvedValue(memorySearch as MemorySearch)
  })

  it('names the project and keeps the folder and capabilities in details', async () => {
    const wrapper = mountMemory()
    await flushPromises()
    expect(wrapper.get('.memory-hint').text()).toContain('Sample')
    const toggle = wrapper.get('.disclosure button')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    await toggle.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    expect(wrapper.get('.disclosure').text()).toContain(memorySearch.root)
    expect(wrapper.get('.disclosure').text()).toContain('memory.search')
    expect(wrapper.find('.memory-source').exists()).toBe(false)
    expect(searchMemory).not.toHaveBeenCalled()
  })

  it('says in one line why a project cannot be searched and leads to the check that repairs it', async () => {
    vi.mocked(fetchMemoryProviders).mockResolvedValue({
      ...memoryProviders,
      providers: [{ ...memoryProviders.providers[1], project_id: projectId }],
    } as MemoryProviders)
    vi.mocked(searchMemory).mockResolvedValue({
      ...memorySearch,
      health: 'unavailable',
      results: [],
      root: '',
      reason: { code: 'knowledge_root_absent', message: 'docs/ does not exist in this project' },
    } as MemorySearch)
    const wrapper = mountMemory()
    await flushPromises()
    const source = wrapper.get('.memory-source')
    expect(source.classes()).toContain('data-empty')
    expect(source.get('.empty-title').text()).toBe('The project has no docs/ folder to search.')
    const repair = source.get('a')
    expect(repair.text()).toBe('Diagnostics')
    expect(parsePlatformRoute(repair.attributes('href') ?? '')).toMatchObject({
      module_id: 'settings',
      // Diagnostics are the workstation's, read in no space.
      scope: { kind: 'global' },
      state: { section: 'diagnostics' },
    })
    await wrapper.get('input').setValue('decision')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.text()).not.toContain('Nothing matched.')
    expect(wrapper.get('.memory-source .empty-title').text()).toBe(
      'The project has no docs/ folder to search.',
    )
  })

  it('replaces search only for an empty source and retries the same query', async () => {
    const wrapper = mountMemory()
    vi.mocked(searchMemory).mockResolvedValueOnce({
      ...memorySearch,
      results: [],
      reason: { code: 'source_empty', message: 'no Markdown files to search' },
    } as MemorySearch)
    await wrapper.get('input').setValue('release')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.text()).toContain('No Markdown files')
    expect(wrapper.text()).not.toContain('Nothing matched.')
    expect(wrapper.find('form').exists()).toBe(false)
    const retry = wrapper.findAll('button').find((button) => button.text() === 'Retry')
    if (!retry) throw new Error('Missing retry')
    await retry.trigger('click')
    await flushPromises()
    expect(searchMemory).toHaveBeenLastCalledWith(projectId, 'release')
    expect(wrapper.get('input').element.value).toBe('release')
    expect(wrapper.get('.memory-result').text()).toBeTruthy()
  })

  it('withdraws old matches on edit and during another search, then names the empty scope', async () => {
    const wrapper = mountMemory()
    const field = wrapper.get('input')
    const form = wrapper.get('form')
    await field.setValue('release')
    await form.trigger('submit')
    await flushPromises()
    expect(wrapper.find('.memory-result button').exists()).toBe(true)
    await field.setValue('another phrase')
    expect(wrapper.find('.memory-result').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Nothing matched.')
    const answer = deferred<MemorySearch>()
    vi.mocked(searchMemory).mockReturnValueOnce(answer.promise)
    await form.trigger('submit')
    expect(wrapper.get('.memory-searching[role="status"]').text()).toContain('Searching')
    expect(wrapper.find('.memory-result').exists()).toBe(false)
    answer.resolve({ ...memorySearch, results: [] } as MemorySearch)
    await flushPromises()
    expect(wrapper.text()).toContain('Nothing matched.')
    expect(wrapper.text()).toMatch(/project documents/i)
    expect(wrapper.emitted('attach')).toBeUndefined()
  })

  it.each([
    [memoryProviders.providers[1], 'no docs/ folder', false],
    [
      { ...memoryProviders.providers[0], capabilities: ['memory.open'] },
      'does not support search',
      true,
    ],
    [{ ...memoryProviders.providers[0], health: 'unavailable' }, 'not answering', false],
  ] as const)('keeps the link and explains %s', async (provider, reason, disabled) => {
    vi.mocked(fetchMemoryProviders).mockResolvedValue({
      ...memoryProviders,
      providers: [{ ...provider, project_id: projectId }],
    } as MemoryProviders)
    const wrapper = mountMemory({
      ...workItem,
      refs: [
        {
          kind: 'memory',
          value: 'mem_0123456789',
          label: 'Decision',
          author: 'writer',
          at: workItem.updated_at,
        },
      ],
    })
    await flushPromises()
    expect(wrapper.get('.memory-row').text()).toContain('mem_0123456789')
    expect(wrapper.get('.memory-source').text()).toContain(reason)
    expect((wrapper.get('input').element as HTMLInputElement).disabled).toBe(disabled)
    if (!disabled) return
    await wrapper.get('input').setValue('decision')
    await wrapper.get('form').trigger('submit')
    expect(searchMemory).not.toHaveBeenCalled()
  })

  it('names a project the registry does not hold', async () => {
    vi.mocked(fetchMemoryProviders).mockResolvedValue({
      ...memoryProviders,
      providers: [],
    } as MemoryProviders)
    const wrapper = mountMemory()
    await flushPromises()
    expect(wrapper.get('.memory-source .empty-title').text()).toBe(
      'The project is not registered with Valkama.',
    )
  })

  it('retries failed provider discovery in place without losing search input', async () => {
    vi.mocked(fetchMemoryProviders)
      .mockReset()
      .mockRejectedValueOnce(new Error('Request timed out'))
      .mockResolvedValueOnce(memoryProviders as MemoryProviders)
    const wrapper = mountMemory()
    await wrapper.get('input').setValue('release decision')
    await flushPromises()
    expect(wrapper.get('.memory-source').text()).toContain(
      "The project's documents could not be checked.",
    )
    await wrapper.get('.memory-source button').trigger('click')
    await flushPromises()
    expect(fetchMemoryProviders).toHaveBeenCalledTimes(2)
    expect(wrapper.find('.memory-source').exists()).toBe(false)
    expect(wrapper.get('.memory-hint').text()).toContain('Sample')
    expect((wrapper.get('input').element as HTMLInputElement).value).toBe('release decision')
  })

  it('distinguishes an empty knowledge list from task links and acknowledges an attachment', async () => {
    const wrapper = mountMemory()
    await flushPromises()
    expect(wrapper.text()).toContain('No memory links attached.')
    await wrapper.get('.data-empty button').trigger('click')
    expect(wrapper.emitted('relations')).toHaveLength(1)
    await wrapper.get('input').setValue('decision')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    const result = memorySearch.results[0]
    const attach = wrapper.get('.memory-result button')
    expect(attach.text()).toBe('Attach')
    await attach.trigger('click')
    expect(wrapper.emitted('attach')).toEqual([
      [{ value: result.external_id, label: result.label }],
    ])
    await wrapper.setProps({
      item: {
        ...workItem,
        refs: [
          {
            kind: 'memory',
            value: result.external_id,
            label: result.label,
            at: workItem.updated_at,
            author: 'writer',
          },
        ],
      },
    })
    expect(wrapper.get('.memory-row').text()).toContain(result.label)
    expect(attach.text()).toBe('Attached')
    expect(attach.attributes('disabled')).toBeDefined()
    wrapper.unmount()
  })

  it('reports the search limit even if the files checked produced no matches', async () => {
    vi.mocked(searchMemory).mockResolvedValue({
      ...memorySearch,
      results: [],
      truncated: true,
    } as MemorySearch)
    const wrapper = mountMemory()
    await flushPromises()
    await wrapper.get('input').setValue('decision')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.text()).toContain('Search limit reached')
    expect(wrapper.text()).not.toContain('Nothing matched.')
    await wrapper.get('input').setValue('another term')
    expect(wrapper.text()).not.toContain('Search limit reached')
    wrapper.unmount()
  })

  it('keeps label and id readable outside a card with no reference resolver', async () => {
    const wrapper = mountMemory({
      ...workItem,
      refs: [
        {
          kind: 'memory',
          value: 'mem_0123456789',
          label: 'Release decision',
          author: 'agent',
          at: '2026-08-15T00:00:00Z',
        },
      ],
    })
    await flushPromises()
    const row = wrapper.get('.memory-row')
    expect(row.text()).toContain('Release decision')
    expect(row.text()).toContain('mem_0123456789')
    expect(row.find('a').exists()).toBe(false)
    expect(row.find('button').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Saved memory references')
  })
})
