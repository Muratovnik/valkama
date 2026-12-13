import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import InputRequestsHub from '@/features/input-requests/components/InputRequestsHub.vue'
import RequestList from '@/features/input-requests/components/RequestList.vue'

import { fetchInputRequests } from '@/shared/api/inputRequestApi.ts'
import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'
import { messages } from '@/shared/i18n/index.ts'

import { requestEntry, requestList } from '../support/inputRequests.ts'
import { requestUrl, withSecurityBootstrap } from '../support/request.ts'

const wrappers: ReturnType<typeof mount>[] = []

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

/** The `index`-th open question, the two spaces taking turns, each asked a minute later. */
function asked(index: number): InputRequestEntry {
  const entry = requestEntry()
  const spaceKey = index % 2 ? 'TASK' : 'OTHER'
  const reference = `${spaceKey}-${String(index + 1)}`
  const minute = new Date(Date.UTC(2026, 10, 1) + index * 60_000).toISOString()
  return {
    target: {
      ...entry.target,
      space_ref: { ...entry.target.space_ref, space_key: spaceKey },
      reference,
    },
    request: {
      ...entry.request,
      request_id: `22222222-2222-4222-8222-${index.toString(16).padStart(12, '0')}`,
      reference,
      title: `Question ${String(index + 1)}`,
      created_at: minute.replace('.000Z', 'Z'),
    },
  }
}

/** The server's list of every space: newest first, cut into pages from `offset` by `limit`. */
function serveInPages(entries: InputRequestEntry[]) {
  const newest = [...entries].reverse()
  const fetchMock = vi.fn<typeof fetch>().mockImplementation(
    withSecurityBootstrap(async (input) => {
      const query = new URL(requestUrl(input), 'https://test.example').searchParams
      const limit = Number(query.get('limit'))
      const offset = Number(query.get('offset') ?? 0)
      const body = {
        ...requestList(newest.slice(offset, offset + limit)),
        limit,
        total: newest.length,
        has_more: offset + limit < newest.length,
      }
      return new Response(JSON.stringify(body))
    }),
  )
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

const pageOf = (indices: readonly number[], offset: number) => ({
  ...requestList(indices.slice(offset, offset + 2).map((index) => asked(index))),
  limit: 2,
  total: indices.length,
  has_more: offset + 2 < indices.length,
})

/** Each request gets the list as it stood at that instant. An unbounded retry fails the check. */
function serveChanging(answer: (call: number, offset: number) => ReturnType<typeof requestList>) {
  const reads: number[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(
      withSecurityBootstrap(async (input) => {
        const query = new URL(requestUrl(input), 'https://test.example').searchParams
        const offset = Number(query.get('offset') ?? 0)
        if (reads.length >= 6) throw new Error('continued reading a changing list')
        const body = answer(reads.length, offset)
        reads.push(offset)
        return new Response(JSON.stringify(body))
      }),
    ),
  )
  return reads
}

function mountInbox() {
  const wrapper = mount(InputRequestsHub, {
    props: { open: false },
    attachTo: document.body,
    global: {
      plugins: [createI18n({ legacy: false, locale: 'en', messages })],
      stubs: { teleport: true },
    },
  })
  wrappers.push(wrapper)
  return wrapper
}

const QUESTIONS = Array.from({ length: 250 }, (_, index) => asked(index))

function pagesRead(fetchMock: ReturnType<typeof serveInPages>) {
  return fetchMock.mock.calls
    .map(([input]) => new URL(requestUrl(input), 'https://test.example'))
    .filter((url) => url.pathname === '/api/modules/planning/requests')
    .map((url) => [url.searchParams.get('limit'), url.searchParams.get('offset')])
}

// Drawing 250 cards is not what is checked, and took past a test's time on a loaded
// machine: the read is checked whole, and the hub's count with its dialog closed.
describe('the list of questions past one page', () => {
  it('reads both pages of 250 open questions into one complete list, newest first', async () => {
    const fetchMock = serveInPages(QUESTIONS)
    const list = await fetchInputRequests()
    expect(pagesRead(fetchMock)).toEqual([
      ['200', null],
      ['200', '200'],
    ])
    expect(list.items.map((entry) => entry.request.request_id)).toEqual(
      [...QUESTIONS].reverse().map((entry) => entry.request.request_id),
    )
    // `has_more` is what the list shows as incomplete: false once every page is read.
    expect([list.total, list.has_more]).toEqual([250, false])
  })

  it.each([
    ['insertion', [4, 3, 2, 1, 0]],
    ['deletion', [2, 1, 0]],
  ] as const)(
    'starts over once after %s and keeps only the second read',
    async (_change, changed) => {
      const reads = serveChanging((call, offset) => {
        const result = pageOf(call === 0 ? [3, 2, 1, 0] : changed, offset)
        if (call === 0)
          result.triage_due = [
            {
              space_ref: asked(3).target.space_ref,
              space: { key: 'TASK', name: 'Tasks' },
              count: 100,
              oldest_at: '2026-11-02T09:12:00Z',
            },
          ]
        return result
      })
      const list = await fetchInputRequests()
      expect(reads.slice(0, 3)).toEqual([0, 2, 0])
      expect(list.items.map((entry) => entry.request.title)).toEqual(
        changed.map((id) => `Question ${id + 1}`),
      )
      expect([list.total, list.has_more, list.triage_due]).toEqual([changed.length, false, []])
    },
  )

  it.each(['overlap', 'no progress', 'wrong end', 'missing source', 'unavailable source'])(
    'reports a partial list after repeated drift (%s)',
    async (problem) => {
      const reads = serveChanging((_call, offset) => {
        const page = pageOf([3, 2, 1, 0], offset)
        if (!offset) return page
        if (problem === 'overlap') page.items[0] = asked(2)
        if (problem === 'no progress') page.items = []
        if (problem === 'wrong end') page.has_more = true
        if (problem === 'missing source') page.coverage = []
        if (problem === 'unavailable source') {
          page.coverage[0] = {
            ...page.coverage[0],
            status: 'unavailable',
            reason: 'store_unavailable',
          }
        }
        return page
      })
      const list = await fetchInputRequests()
      expect(reads).toEqual([0, 2, 0, 2])
      expect(list.has_more).toBe(true)
      expect(list.items.map((entry) => entry.request.title)).toEqual(['Question 4', 'Question 3'])
      if (problem === 'unavailable source') expect(list.coverage[0]?.status).toBe('unavailable')
    },
  )

  it('distinguishes equal request ids in two stores', async () => {
    const first = asked(3)
    const second = asked(3)
    second.target.space_ref.data_scope_id = '99999999-2222-4333-8444-555566667777'
    const reads = serveChanging((_call, offset) => ({
      ...requestList([offset ? second : first]),
      coverage: [first, second].map((entry) => ({
        space_ref: entry.target.space_ref,
        status: 'searched' as const,
        reason: null,
      })),
      limit: 1,
      total: 2,
      has_more: offset === 0,
    }))
    const list = await fetchInputRequests()
    expect(reads).toEqual([0, 1])
    expect(list.has_more).toBe(false)
    expect(list.items).toEqual([first, second])
  })

  it('never calls an incomplete empty read an empty inbox', async () => {
    serveChanging(() => ({ ...requestList([]), total: 1, has_more: true }))
    const wrapper = mountInbox()
    await flushPromises()
    expect(wrapper.emitted('count')?.at(-1)).toEqual([{ value: 0, incomplete: true }])
    const list = mount(RequestList, {
      props: {
        answered: [],
        drafts: {},
        entries: [],
        failed: false,
        loading: false,
        partial: false,
        result: await fetchInputRequests(),
        waiting: new Set<string>(),
      },
      global: { plugins: [createI18n({ legacy: false, locale: 'en', messages })] },
    })
    wrappers.push(list)
    expect(list.text()).toContain('The list changed while it was read')
    expect(list.text()).not.toContain('No questions need your answer.')
    expect(list.text()).not.toContain('Some sources are unavailable.')
    await list.setProps({ result: requestList([]), partial: true })
    expect(list.text()).toContain('Some sources are unavailable.')
    expect(list.text()).not.toContain('The list changed while it was read')
    await list.setProps({ partial: false })
    expect(list.text()).toContain('No questions need your answer.')
  })

  it('counts all 250 on the rail and does not call the count incomplete', async () => {
    const fetchMock = serveInPages(QUESTIONS)
    const wrapper = mountInbox()
    await flushPromises()
    expect(pagesRead(fetchMock).length).toBeGreaterThanOrEqual(2)
    expect(wrapper.emitted('count')?.at(-1)).toEqual([{ value: 250, incomplete: false }])
  })
})
