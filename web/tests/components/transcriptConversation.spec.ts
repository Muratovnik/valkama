import { defineComponent, h } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'

import TranscriptConversation from '@/features/session-open/TranscriptConversation.vue'

import { i18n } from '@/shared/i18n/index.ts'
import { provideTranscriptOpening, provideTranscriptScope } from '@/shared/lib/sessionReading.ts'
import MetaLine from '@/shared/ui/MetaLine.vue'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})
const reviewAgent = () => 'Review agent'
const openLabel = () => 'Open session'
const identity = { client: 'claude', session_id: 'fiction-session', agent_id: 'fiction-review' }
const mountConversation = () =>
  mount(TranscriptConversation, {
    props: { target: identity, active: true },
    global: { plugins: [i18n] },
  })
const page = (entries: object[], before: string | null, after: string, live = true) => ({
  state: 'ready',
  skipped: 0,
  entries,
  before,
  after,
  live,
})
const message = (id: string) => ({ id, kind: 'assistant', text: id })

it.each([true, false])('returns to the end before a new entry, live=%s', async (live) => {
  const load = vi.fn(async () => Response.json(page([message('recent')], null, 'head', live)))
  vi.stubGlobal('fetch', load)
  const wrapper = mountConversation()
  try {
    await flushPromises()
    const history = wrapper.get('[role="region"]')
    const feed = history.element as HTMLElement
    Object.defineProperty(feed, 'clientHeight', { value: 100 })
    Object.defineProperty(feed, 'scrollHeight', { value: 640 })
    feed.scrollTop = 539.5
    await history.trigger('scroll')
    expect(wrapper.find('button').exists()).toBe(false)
    feed.scrollTop = 320
    await history.trigger('scroll')
    const button = wrapper.get('button')
    expect(button.attributes('aria-label')).toBe(i18n.global.t('transcript.latest'))
    await button.trigger('click')
    expect(feed.scrollTop).toBe(640)
    expect(load).toHaveBeenCalledTimes(1)
    expect(wrapper.find('button').exists()).toBe(false)
  } finally {
    wrapper.unmount()
  }
})

it('resumes a retry interrupted by session details and ignores its late answer', async () => {
  let release = (_answer: Response) => {}
  const delayed = new Promise<Response>((resolve) => {
    release = resolve
  })
  const get = vi
    .fn<() => Promise<Response>>()
    .mockResolvedValueOnce(new Response('{}', { status: 503 }))
    .mockReturnValueOnce(delayed)
    .mockResolvedValueOnce(Response.json(page([message('resumed')], null, 'tail', false)))
  vi.stubGlobal('fetch', get)
  const wrapper = mountConversation()
  try {
    await flushPromises()
    await wrapper.get('button').trigger('click')
    await flushPromises()
    expect(get).toHaveBeenCalledTimes(2)
    await wrapper.setProps({ active: false })
    await wrapper.setProps({ active: true })
    await flushPromises()
    expect(wrapper.text()).toContain('resumed')
    release(Response.json(page([message('obsolete')], null, 'old', false)))
    await flushPromises()
    expect(wrapper.text()).not.toContain('obsolete')
  } finally {
    wrapper.unmount()
  }
})

it('preserves the reader position across earlier pages and new entries and clears replaced data', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  let replaced = false
  const get = vi.fn(async (url: string, init?: RequestInit) => {
    const params = new URL(url, 'http://localhost').searchParams
    if (replaced) return Response.json({ ...page([], null, ''), state: 'reset' })
    if (params.get('before') === 'oldest')
      return new Promise<Response>((resolve) => {
        init?.signal?.addEventListener('abort', () => resolve(Response.json(page([], null, ''))))
      })
    if (params.has('before'))
      return Response.json(page([message('earlier')], 'oldest', 'old-after'))
    if (params.has('after'))
      return Response.json(page([message('recent'), message('new')], null, 'next'))
    return Response.json(page([message('recent')], 'older', 'head'))
  })
  vi.stubGlobal('fetch', get)
  const wrapper = mountConversation()
  try {
    await flushPromises()
    expect(wrapper.get('li').text()).toContain('recent')
    const feed = wrapper.get('[role="region"]').element as HTMLElement
    Object.defineProperties(feed, {
      clientHeight: { value: 100 },
      scrollHeight: { get: () => 200 * wrapper.findAll('li').length },
    })
    feed.scrollTop = 6
    await wrapper.get('[role="region"]').trigger('scroll')
    await flushPromises()
    expect(wrapper.findAll('li')).toHaveLength(2)
    expect(feed.scrollTop).toBe(206)
    await vi.advanceTimersByTimeAsync(3000)
    await flushPromises()
    expect(wrapper.findAll('li')).toHaveLength(3)
    expect(wrapper.get('button').attributes('aria-label')).toContain('New entries: 1')
    expect(feed.scrollTop).toBe(206)
    expect(
      get.mock.calls.map(([url]) => new URL(url, 'http://localhost').searchParams.get('after')),
    ).toEqual([null, null, 'head'])
    expect(
      get.mock.calls.map(([url]) => new URL(url, 'http://localhost').searchParams.get('children')),
    ).toEqual(['1', null, '1'])
    feed.scrollTop = 0
    await wrapper.get('[role="region"]').trigger('scroll')
    const priorRead = get.mock.calls.at(-1)?.[1]?.signal
    expect(priorRead?.aborted).toBe(false)
    await wrapper.get('button').trigger('click')
    expect(priorRead?.aborted).toBe(true)
    expect(feed.scrollTop).toBe(600)
    replaced = true
    await vi.advanceTimersByTimeAsync(3000)
    await flushPromises()
    expect(wrapper.get('[role="status"]').text()).toBe(i18n.global.t('transcript.reset'))
    expect(wrapper.findAll('li')).toHaveLength(0)
  } finally {
    wrapper.unmount()
  }
})

it('keeps the conversation on a failed prepend and resumes from the same cursor', async () => {
  let release = (_answer: Response) => {}
  const delayed = new Promise<Response>((resolve) => {
    release = resolve
  })
  const get = vi
    .fn<(url: string) => Promise<Response>>()
    .mockResolvedValueOnce(Response.json(page([message('recent')], 'previous', 'head', false)))
    .mockReturnValueOnce(delayed)
    .mockResolvedValueOnce(Response.json(page([message('older')], null, 'mid', false)))
  vi.stubGlobal('fetch', get)
  const wrapper = mountConversation()
  try {
    await flushPromises()
    const region = wrapper.get('[role="region"]')
    Object.defineProperties(region.element, {
      clientHeight: { value: 200 },
      scrollHeight: { value: 800 },
    })
    await region.trigger('scroll')
    await region.trigger('scroll')
    expect(get).toHaveBeenCalledTimes(2)
    expect(wrapper.get('li').text()).toContain('recent')
    release(new Response('{}', { status: 503 }))
    await flushPromises()
    await region.trigger('scroll')
    expect(get).toHaveBeenCalledTimes(2)
    expect(wrapper.get('li').text()).toContain('recent')
    const retry = wrapper.get('button')
    expect(retry.text()).toBe(i18n.global.t('transcript.retry'))
    await retry.trigger('click')
    await flushPromises()
    expect(wrapper.findAll('li p').map((p) => p.text())).toEqual(['older', 'recent'])
    expect(
      get.mock.calls.map(([url]) => new URL(url, 'http://localhost').searchParams.get('before')),
    ).toEqual([null, 'previous', 'previous'])
  } finally {
    wrapper.unmount()
  }
})

it('fills a short feed without scrolling and stops on a stalled history cursor', async () => {
  const get = vi
    .fn<(url: string) => Promise<Response>>()
    .mockResolvedValueOnce(Response.json(page([message('recent')], 'previous', 'head', false)))
    .mockResolvedValueOnce(Response.json(page([], 'previous', 'mid', false)))
  vi.stubGlobal('fetch', get)
  const wrapper = mount(TranscriptConversation, {
    props: { target: identity, active: false },
    global: { plugins: [i18n] },
  })
  try {
    const feed = wrapper.get('[role="region"]')
    Object.defineProperty(feed.element, 'clientHeight', { value: 300 })
    expect(get).not.toHaveBeenCalled()
    await wrapper.setProps({ active: true })
    await flushPromises()
    expect(get).toHaveBeenCalledTimes(2)
    expect(wrapper.get('li').text()).toContain('recent')
    expect(wrapper.get('button').text()).toBe(i18n.global.t('transcript.retry'))
  } finally {
    wrapper.unmount()
  }
})

it('offers the confirmed author in the primary store and leaves other authors plain', async () => {
  const select = vi.fn()
  const wrap = (local: boolean, confirmed: boolean) =>
    mount(
      defineComponent({
        setup() {
          provideTranscriptOpening(select, openLabel)
          provideTranscriptScope(() => local)
          const author = confirmed ? identity : null
          return () =>
            h(
              MetaLine,
              {
                when: 'now',
                authorLabel: 'Review agent',
                identity: author,
                session: 'signed-text',
              },
              { default: reviewAgent },
            )
        },
      }),
      { global: { plugins: [i18n] } },
    )
  const known = wrap(true, true)
  await known.get('[role="button"]').trigger('click')
  expect(select).toHaveBeenCalledWith(identity)
  known.unmount()
  for (const [local, confirmed] of [
    [false, true],
    [true, false],
  ] as const) {
    const entry = wrap(local, confirmed)
    expect(entry.text()).toContain('Review agent')
    expect(entry.find('[role="button"]').exists()).toBe(false)
    entry.unmount()
  }
})

it('explains why an older fork can show only part of its conversation even on an empty page', async () => {
  for (const entries of [[], [message('verified child text')]]) {
    vi.stubGlobal('fetch', async () =>
      Response.json({
        ...page(entries, null, 'end', false),
        visibility: 'verified_thread_only',
      }),
    )
    const wrapper = mountConversation()
    try {
      await flushPromises()
      expect(wrapper.get('[role="status"]').text()).toBe(i18n.global.t('transcript.verifiedOnly'))
      expect(wrapper.findAll('li')).toHaveLength(entries.length)
    } finally {
      wrapper.unmount()
    }
  }
})

it('bounds a long live tail and keeps the backward cursor of its replacement page', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  let first = 0
  let next = 0
  let before: string | null = null
  vi.stubGlobal('fetch', async (url: string) => {
    const params = new URL(url, 'http://localhost').searchParams
    if (params.has('before')) {
      before = params.get('before')
      return Response.json(page([message('read-back')], null, 'old'))
    }
    const ids = Array.from({ length: 30 }, () => message(String(++next)))
    if (params.has('after')) return Response.json(page(ids, null, String(next)))
    first++
    return Response.json(page(ids, `start-${String(first)}`, String(next)))
  })
  const wrapper = mountConversation()
  try {
    await flushPromises()
    for (let count = 0; count < 8; count++) {
      await vi.advanceTimersByTimeAsync(3000)
      await flushPromises()
    }
    expect(first).toBe(2)
    expect(wrapper.findAll('li')).toHaveLength(30)
    const region = wrapper.get('[role="region"]')
    Object.defineProperty(region.element, 'clientHeight', { value: 100 })
    await region.trigger('scroll')
    await flushPromises()
    expect(before).toBe('start-2')
    expect(wrapper.get('li').text()).toContain('read-back')
  } finally {
    wrapper.unmount()
  }
})

it.each([30, 31, 68])(
  'reads all %i remaining entries when a live session closes',
  async (count) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const calls: Array<string | null> = []
    const ids = Array.from({ length: count + 1 }, (_, id) => `line-${String(id)}`)
    vi.stubGlobal('fetch', async (url: string) => {
      const after = new URL(url, 'http://localhost').searchParams.get('after')
      calls.push(after)
      if (!after) return Response.json(page([message('line-0')], null, '1'))
      const start = Number(after)
      const next = Math.min(start + 30, ids.length)
      return Response.json({
        ...page(
          ids.slice(start, next).map((id) => message(id)),
          null,
          String(next),
          false,
        ),
        has_newer: next < ids.length,
      })
    })
    const wrapper = mountConversation()
    try {
      await flushPromises()
      expect(wrapper.get('li').text()).toContain('line-0')
      await vi.advanceTimersByTimeAsync(3000)
      for (let i = 0; i < 3; i++) {
        await flushPromises()
        await vi.advanceTimersByTimeAsync(1)
      }
      expect(wrapper.findAll('li p').map((row) => row.text())).toEqual(ids)
      await vi.advanceTimersByTimeAsync(6000)
      expect(calls).toEqual([
        null,
        ...Array.from({ length: Math.ceil(count / 30) }, (_, i) => String(1 + 30 * i)),
      ])
    } finally {
      wrapper.unmount()
    }
  },
)

it('matches reversed results to calls on an earlier page by identity', async () => {
  const first = 'a'.repeat(24)
  const second = 'b'.repeat(24)
  vi.stubGlobal('fetch', async (url: string) => {
    const earlier = new URL(url, 'http://localhost').searchParams.has('before')
    return Response.json(
      earlier
        ? page(
            [
              { id: 'call1', kind: 'tool', name: 'Read', pair_id: first },
              { id: 'call2', kind: 'tool', name: 'Search', pair_id: second },
            ],
            null,
            'mid',
            false,
          )
        : page(
            [
              { id: 'result2', kind: 'result', status: 'error', pair_id: second },
              { id: 'result1', kind: 'result', status: 'ok', pair_id: first },
            ],
            'mid',
            'end',
            false,
          ),
    )
  })
  const wrapper = mountConversation()
  try {
    await flushPromises()
    expect(wrapper.findAll('li')).toHaveLength(2)
    const result = wrapper.get('li')
    await result.get('button').trigger('click')
    expect(result.get('.transcript-call-meta code').text()).toBe(second)
    const region = wrapper.get('[role="region"]')
    Object.defineProperty(region.element, 'clientHeight', { value: 100 })
    await region.trigger('scroll')
    await flushPromises()
    const rows = wrapper.findAll('li')
    expect(rows).toHaveLength(3)
    expect(rows[1]?.element).toBe(result.element)
    const marks = wrapper.findAll('[data-dimension="transcript-result"]')
    expect(marks.map((mark) => mark.attributes('data-state'))).toEqual(['ok', 'error', 'ok'])
    expect(rows[1]?.text()).toContain(i18n.global.t('transcript.error'))
    expect(rows[2]?.text()).toContain(i18n.global.t('transcript.ok'))
    expect(rows[1]?.attributes('data-transcript-result')).toBe('result2')
    expect(rows[1]?.get('button').attributes('aria-expanded')).toBe('true')
    for (const [index, name, pair] of [
      [0, 'Read', first],
      [1, 'Search', second],
      [2, 'Read', first],
    ] as const) {
      const row = rows[index]
      if (!row) throw new Error(`Missing transcript row ${index}`)
      expect(row.text()).toContain(name)
      const toggle = row.get('button')
      if (toggle.attributes('aria-expanded') === 'false') await toggle.trigger('click')
      expect(row.get('.transcript-call-meta code').text()).toBe(pair)
    }
  } finally {
    wrapper.unmount()
  }
})
