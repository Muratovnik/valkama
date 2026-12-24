import { h, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import InspectorEvidence from '@/widgets/work-item-inspector/components/InspectorEvidence.vue'
import InspectorMemory from '@/widgets/work-item-inspector/components/InspectorMemory.vue'
import InspectorReferenceScope from '@/widgets/work-item-inspector/components/InspectorReferenceScope.vue'

import { messages } from '@/shared/i18n/index.ts'
import { provideTranscriptScope } from '@/shared/lib/sessionReading.ts'
import RichText from '@/shared/ui/RichText.vue'

import { deferred, workItemFixture } from '../fixtures/workItem.ts'
import { requestUrl } from '../support/request.ts'

const MEMORY = 'mem_day_ab12'
const LESSON = 'lsn_b01234'
const item = workItemFixture('Learning', 1)
item.refs = [MEMORY, LESSON, 'docs/notes.md'].map((value, index) => ({
  kind: 'memory',
  value,
  at: item.updated_at,
  author: 'writer',
  label: index === 0 ? 'Release decision' : '',
}))

function answer(id: string, text: string) {
  return Response.json({
    interface_version: 'valkama-memory-api',
    work_item_id: item.work_item_id,
    id,
    text,
    truncated: false,
  })
}

const origins = {
  Memory: () => h(InspectorMemory, { item, writable: true, projectId: '' }),
  Relations: () => h(InspectorEvidence, { item }),
  Text: () => h(RichText, { source: `See ${MEMORY} and ${LESSON}, not mem_unattached.` }),
}

function card(origin: keyof typeof origins) {
  const fetch = vi.fn<typeof globalThis.fetch>()
  vi.stubGlobal('fetch', fetch)
  const primary = ref(true)
  const current = ref({ ...item })
  const render = () =>
    h(InspectorReferenceScope, { item: current.value }, { default: origins[origin] })
  const host = {
    setup() {
      provideTranscriptScope(() => primary.value)
      return render
    },
  }
  const wrapper = mount(host, {
    attachTo: document.body,
    global: {
      plugins: [
        createI18n({
          legacy: false,
          locale: 'en',
          messages,
          datetimeFormats: { en: { activity: { year: 'numeric' } } },
        }),
      ],
      stubs: { VIcon: true },
    },
  })
  const links = wrapper.findAll('[role="button"]')
  expect(links.map((link) => link.text())).toEqual([MEMORY, LESSON])
  return { wrapper, fetch, memory: links[0], lesson: links[1], current, primary }
}

function dialog() {
  const panel = document.querySelector<HTMLElement>('[role="dialog"]')
  if (!panel) throw new Error('Memory dialog did not open')
  return panel
}

function press(name: string) {
  const button = [...dialog().querySelectorAll('button')].find(
    (control) =>
      control.textContent?.trim() === name || control.getAttribute('aria-label') === name,
  )
  if (!button) throw new Error(`Missing dialog button ${name}`)
  button.click()
}

let mounted: ReturnType<typeof card> | undefined
afterEach(() => {
  mounted?.wrapper.unmount()
  mounted = undefined
  vi.unstubAllGlobals()
})

describe('attached memory in the inspector', () => {
  it.each(['Memory', 'Relations', 'Text'] as const)(
    'reads only on opening from %s, draws its Markdown and leaves HTML as words',
    async (origin) => {
      mounted = card(origin)
      const { fetch, memory } = mounted
      await flushPromises()
      expect(fetch).not.toHaveBeenCalled()
      const content = 'Plan\n<img src=x onerror=alert(1)> [follow](https://example.test/)'
      fetch.mockResolvedValueOnce(answer(MEMORY, content))
      await memory.trigger('click')
      await flushPromises()
      expect(fetch).toHaveBeenCalledTimes(1)
      const [input, options] = fetch.mock.calls[0]
      const requested = new URL(requestUrl(input), 'http://localhost')
      expect(requested.pathname).toBe('/api/memory/record')
      expect(Object.fromEntries(requested.searchParams)).toEqual({
        work_item_id: item.work_item_id,
        id: MEMORY,
      })
      expect(options?.cache).toBe('no-store')
      expect(dialog().textContent).toContain('<img src=x onerror=alert(1)>')
      expect(dialog().querySelector('img')).toBeNull()
      expect(dialog().querySelector('a')?.getAttribute('href')).toBe('https://example.test/')
      expect(dialog().textContent).not.toContain('](')
      expect(dialog().textContent).toContain('Release decision')
    },
  )

  it('cancels on close, ignores a late answer, and drops the open record on detach', async () => {
    mounted = card('Memory')
    const { fetch, memory, lesson, current } = mounted
    const pending = deferred<Response>()
    fetch.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(answer(LESSON, 'New lesson'))
    await memory.trigger('click')
    expect(dialog().querySelector('[aria-busy="true"]')).toBeTruthy()
    press('Close')
    await flushPromises()
    expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(true)
    await lesson.trigger('click')
    await flushPromises()
    expect(dialog().textContent).toContain('New lesson')
    pending.resolve(answer(MEMORY, 'Old decision'))
    await flushPromises()
    expect(dialog().textContent).toContain('New lesson')
    expect(dialog().textContent).not.toContain('Old decision')
    current.value.refs = []
    await flushPromises()
    expect(document.querySelector('[role="dialog"]')).toBeNull()
  })

  it('discards the open text on changing tasks even when they share the same id', async () => {
    mounted = card('Memory')
    const { fetch, memory, current } = mounted
    fetch.mockResolvedValueOnce(answer(MEMORY, 'Private decision'))
    await memory.trigger('click')
    await flushPromises()
    expect(dialog().textContent).toContain('Private decision')
    current.value = { ...workItemFixture('Learning', 2), refs: item.refs }
    await flushPromises()
    expect(dialog().textContent).toContain('Private decision')
    current.value = { ...item, work_item_id: '00000000-0000-4000-8000-000000000321' }
    await flushPromises()
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('does not resolve the same pointer in a different store', async () => {
    mounted = card('Memory')
    mounted.primary.value = false
    await flushPromises()
    expect(mounted.wrapper.text()).toContain(MEMORY)
    expect(mounted.wrapper.findAll('[role="button"]')).toHaveLength(0)
    expect(mounted.fetch).not.toHaveBeenCalled()
  })

  it.each([
    [404, 'memory_missing', 'could not find this record'],
    [503, 'memory_disconnected', 'access key'],
    [502, 'memory_unavailable', 'Could not load'],
  ] as const)('keeps the label on HTTP %i and retries in place', async (status, code, message) => {
    mounted = card('Memory')
    const { fetch, memory } = mounted
    fetch
      .mockResolvedValueOnce(Response.json({ error: { code } }, { status }))
      .mockResolvedValueOnce(answer(LESSON, 'Wrong record'))
      .mockResolvedValueOnce(answer(MEMORY, 'Recovered'))
    await memory.trigger('click')
    await flushPromises()
    expect(dialog().textContent).toContain(message)
    expect(dialog().textContent).toContain('Release decision')
    press('Retry')
    await flushPromises()
    expect(dialog().textContent).toContain('Could not load')
    expect(dialog().textContent).not.toContain('Wrong record')
    press('Retry')
    await flushPromises()
    expect(dialog().textContent).toContain('Recovered')
    expect(fetch).toHaveBeenCalledTimes(3)
  })
})
