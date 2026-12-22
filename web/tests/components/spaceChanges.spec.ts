import { flushPromises, mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'

import SpaceChanges from '@/features/session-open/SpaceChanges.vue'

import { fetchSpaceChanges } from '@/shared/api/turnResultApi.ts'
import { i18n } from '@/shared/i18n/index.ts'

import { present } from '../support/present.ts'
import { requestUrl } from '../support/request.ts'

vi.mock('@/shared/api/turnResultApi.ts', async (original) => ({
  ...(await original<typeof import('@/shared/api/turnResultApi.ts')>()),
  fetchSpaceChanges: vi.fn(),
}))

const store = '12345678-1234-4234-8234-123456789abc'

it('moves the reading position only by explicit action and keeps equal times apart', async () => {
  const scope = {
    space: { space_key: 'DEMO', data_scope_id: '12345678-1234-4234-8234-123456789abc' },
    kinds: [],
    labels: [],
    project: null,
  }
  const api = vi.mocked(fetchSpaceChanges)
  const key = `valkama.activity.1.${JSON.stringify(scope)}`
  localStorage.removeItem(key)
  const at = '2026-01-02T00:00:00Z'
  api
    .mockResolvedValueOnce({
      items: [
        { reference: 'DEMO-2', event_id: 6, action: 'request_created', at },
        { reference: 'DEMO-2', event_id: 7, action: 'commit_attached', at },
      ],
      cursor: 7,
      anchor: 'b'.repeat(64),
      reset: false,
      has_more: false,
    })
    .mockResolvedValueOnce({
      items: [],
      cursor: 7,
      anchor: 'b'.repeat(64),
      reset: false,
      has_more: false,
    })
  const view = mount(SpaceChanges, { props: { scope, store }, global: { plugins: [i18n] } })
  try {
    await flushPromises()
    // The numbers stand on the closed line, and opening it writes no mark.
    const line = view.get('button[aria-expanded="false"]')
    expect(line.text()).toBe('Changes in the spaces (2): new questions 1, commits 1')
    expect(view.emitted('count')?.at(-1)).toEqual([{ value: 2, incomplete: false }])
    await line.trigger('click')
    expect(view.findAll('li')).toHaveLength(2)
    // The event and its day are two texts of one line, apart when it is copied or read out.
    expect(view.get('li').text()).toMatch(/New question · \S/u)
    const first = view.get('li:first-child a')
    const second = view.get('li:last-child a')
    expect(first.attributes('href')).not.toBe(second.attributes('href'))
    await second.trigger('click', { ctrlKey: true })
    expect(view.emitted('open')).toBeUndefined()
    vi.stubGlobal('valkamaDesktop', {})
    await second.trigger('auxclick', { button: 1 })
    expect(view.emitted('open')?.[0]?.[0]).toMatchObject({
      scope: { space_ref: scope.space },
      state: { history_event: 'DEMO-2:7' },
    })
    await second.trigger('click')
    expect(view.emitted('open')?.[1]).toEqual(view.emitted('open')?.[0])
    expect(localStorage.getItem(key)).toBeNull()
    await present(
      view.findAll('button').find((button) => button.text() === 'Mark as read'),
      'Mark as read',
    ).trigger('click')
    await flushPromises()
    expect(localStorage.getItem(key)).toBe(`7.${'b'.repeat(64)}`)
    expect(api.mock.calls.map((call) => call[1])).toEqual([null, 7])
    expect(view.text()).toBe('No new questions, decisions or commits.')
  } finally {
    vi.unstubAllGlobals()
    view.unmount()
    localStorage.removeItem(key)
  }
})

it('waits for confirmation to replay the journal after a restore and saves the lower position', async () => {
  const scope = {
    space: { space_key: 'DEMO', data_scope_id: '12345678-1234-4234-8234-123456789abc' },
    kinds: [],
    labels: [],
    project: null,
  }
  const key = `valkama.activity.1.${JSON.stringify(scope)}`
  const saved = `42.${'a'.repeat(64)}`
  localStorage.setItem(key, saved)
  const api = vi.mocked(fetchSpaceChanges)
  api
    .mockReset()
    .mockResolvedValueOnce({
      items: [],
      cursor: 0,
      anchor: 'b'.repeat(64),
      reset: true,
      has_more: false,
    })
    .mockResolvedValueOnce({
      items: [
        { reference: 'DEMO-3', event_id: 4, action: 'request_created', at: '2026-01-01T00:00:00Z' },
      ],
      cursor: 4,
      anchor: 'c'.repeat(64),
      reset: false,
      has_more: false,
    })
    .mockResolvedValueOnce({
      items: [],
      cursor: 4,
      anchor: 'c'.repeat(64),
      reset: false,
      has_more: false,
    })
  const view = mount(SpaceChanges, { props: { scope, store }, global: { plugins: [i18n] } })
  try {
    await flushPromises()
    expect(localStorage.getItem(key)).toBe(saved)
    expect(api.mock.calls[0]?.[1]).toBe(42)
    expect(api.mock.calls[0]?.[3]).toBe('a'.repeat(64))
    await view.get('[role="status"] button').trigger('click')
    await flushPromises()
    expect(view.get('li a').text()).toContain('DEMO-3')
    expect(api.mock.calls[1]?.[1]).toBe(0)
    const buttons = view.findAll('button')
    expect(buttons).toHaveLength(2)
    await present(buttons.at(-1), 'Mark as read').trigger('click')
    await flushPromises()
    expect(localStorage.getItem(key)).toBe(`4.${'c'.repeat(64)}`)
    expect(api.mock.calls[2]?.[1]).toBe(4)
  } finally {
    view.unmount()
    localStorage.removeItem(key)
  }
})

it('keeps the newer position when a second window confirms a replay first', async () => {
  const scope = {
    space: { space_key: 'DEMO', data_scope_id: '12345678-1234-4234-8234-123456789abc' },
    kinds: [],
    labels: [],
    project: null,
  }
  const key = `valkama.activity.1.${JSON.stringify(scope)}`
  localStorage.setItem(key, '42')
  const api = vi.mocked(fetchSpaceChanges)
  const position = { items: [], cursor: 7, anchor: 'c'.repeat(64), has_more: false, reset: false }
  api
    .mockReset()
    .mockResolvedValueOnce({ ...position, cursor: 0, reset: true })
    .mockResolvedValueOnce(position)
  const view = mount(SpaceChanges, { props: { scope, store }, global: { plugins: [i18n] } })
  try {
    await flushPromises()
    expect(api.mock.calls[0]?.[1]).toBe(42)
    expect(api.mock.calls[0]?.[3]).toBeUndefined()
    const resumed = `7.${position.anchor}`
    localStorage.setItem(key, resumed)
    await view.get('[role="status"] button').trigger('click')
    await flushPromises()
    expect(api.mock.calls[1]?.[1]).toBe(7)
    expect(localStorage.getItem(key)).toBe(resumed)
  } finally {
    view.unmount()
    localStorage.removeItem(key)
  }
})

const page = (reference: string) =>
  Response.json({
    items: [{ reference, event_id: 6, action: 'request_created', at: '2026-01-02T00:00:00Z' }],
    cursor: 6,
    anchor: 'b'.repeat(64),
    reset: false,
    has_more: false,
  })

it('rejects a foreign event and keeps the previous cursor for a valid retry', async () => {
  const scope = {
    space: { space_key: 'DEMO', data_scope_id: '12345678-1234-4234-8234-123456789abc' },
    kinds: ['bug'],
    labels: ['today'],
    project: 'alpha',
  }
  const key = `valkama.activity.1.${JSON.stringify(scope)}`
  const saved = `5.${'a'.repeat(64)}`
  localStorage.setItem(key, saved)
  const actual = await vi.importActual<typeof import('@/shared/api/turnResultApi.ts')>(
    '@/shared/api/turnResultApi.ts',
  )
  vi.mocked(fetchSpaceChanges).mockReset().mockImplementation(actual.fetchSpaceChanges)
  const transport = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(page('OTHER-3'))
    .mockResolvedValueOnce(page('OTHER-4'))
    .mockResolvedValueOnce(page('DEMO-3'))
  const view = mount(SpaceChanges, {
    attachTo: document.body,
    props: { scope, store },
    global: { plugins: [i18n] },
  })
  try {
    await flushPromises()
    expect(localStorage.getItem(key)).toBe(saved)
    const panel = view.get('section').element
    for (let attempt = 0; attempt < 2; attempt++) {
      const retry = view.get<HTMLButtonElement>('[role="status"] button')
      retry.element.focus()
      await retry.trigger('click')
      expect(document.activeElement).toBe(panel)
      await flushPromises()
    }
    expect(view.get('li a').text()).toContain('DEMO-3')
    expect(localStorage.getItem(key)).toBe(saved)
    expect(transport).toHaveBeenCalledTimes(3)
    for (const [url] of transport.mock.calls) {
      const query = new URL(requestUrl(url), 'https://test.example').searchParams
      expect(Object.fromEntries(query)).toEqual({
        data_scope_id: scope.space.data_scope_id,
        space_key: 'DEMO',
        task_kind: 'bug',
        task_label: 'today',
        project_id: 'alpha',
        after: '5',
        anchored: '1',
        anchor: 'a'.repeat(64),
      })
    }
  } finally {
    view.unmount()
    transport.mockRestore()
    localStorage.removeItem(key)
  }
})

it('reads every space at once, a day back before the first mark, and links each card to its own', async () => {
  localStorage.removeItem('valkama.activity.1.null')
  const actual = await vi.importActual<typeof import('@/shared/api/turnResultApi.ts')>(
    '@/shared/api/turnResultApi.ts',
  )
  vi.mocked(fetchSpaceChanges).mockReset().mockImplementation(actual.fetchSpaceChanges)
  const at = '2026-01-02T00:00:00Z'
  const transport = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
    Response.json({
      items: [
        { reference: 'DEMO-3', event_id: 6, action: 'request_answered', at },
        { reference: 'OTHER-4', event_id: 7, action: 'commit_attached', at },
      ],
      cursor: 7,
      anchor: 'b'.repeat(64),
      reset: false,
      has_more: true,
    }),
  )
  const view = mount(SpaceChanges, { props: { scope: null, store }, global: { plugins: [i18n] } })
  try {
    await flushPromises()
    expect(new URL(requestUrl(transport.mock.calls[0]?.[0]), 'https://t.example').search).toBe(
      '?anchored=1&recent=1',
    )
    // One page of what is new is a floor, and says so.
    expect(view.text()).toContain('Changes in the spaces (2+): answers 1, commits 1')
    expect(view.emitted('count')?.at(-1)).toEqual([{ value: 2, incomplete: true }])
    await view.get('li:last-child a').trigger('click')
    expect(view.emitted('open')?.[0]?.[0]).toMatchObject({
      scope: { space_ref: { data_scope_id: store, space_key: 'OTHER' } },
    })
  } finally {
    view.unmount()
    transport.mockRestore()
  }
})
