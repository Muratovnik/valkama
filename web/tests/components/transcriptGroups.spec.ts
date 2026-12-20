import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'

import TranscriptConversation from '@/features/session-open/TranscriptConversation.vue'

import { i18n } from '@/shared/i18n/index.ts'

const target = { client: 'claude', session_id: 'sample' }
const turn = (entries: object[], live = false, before: string | null = null) =>
  Response.json({ state: 'ready', entries, before, after: 'tail', live, skipped: 0 })

function pair(id: string, name = 'exec', status?: string) {
  const pair_id = id.repeat(24)
  return [
    { id, kind: 'tool', name, pair_id, detail_token: id },
    { id: `${id}-result`, kind: 'result', pair_id, status, detail_token: `${id}-log` },
  ]
}
async function open(entries: object[], live = false) {
  const request = vi.fn().mockResolvedValueOnce(turn(entries, live))
  vi.stubGlobal('fetch', request)
  const wrapper = mount(TranscriptConversation, {
    props: { target, active: true },
    global: { plugins: [i18n] },
  })
  await flushPromises()
  return { wrapper, request }
}
afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('holds the chosen disclosure through later layout passes and resumes following on demand', async () => {
  const observers = new Map<Element, ResizeObserverCallback>()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      private readonly callback: ResizeObserverCallback
      constructor(callback: ResizeObserverCallback) {
        this.callback = callback
      }
      observe(element: Element) {
        observers.set(element, this.callback)
      }
      unobserve(element: Element) {
        observers.delete(element)
      }
      disconnect() {}
    },
  )
  const { wrapper, request } = await open([...pair('a'), ...pair('b'), ...pair('c')])
  try {
    const region = wrapper.get('[role="region"]')
    const box = region.element as HTMLElement
    let height = 400
    Object.defineProperties(box, {
      clientHeight: { value: 200 },
      scrollHeight: { get: () => height },
    })
    box.scrollTop = 200
    const resize = () => observers.get(box)?.([], {} as ResizeObserver)
    const group = wrapper.get('[data-transcript-group] button')
    await group.trigger('click')
    await flushPromises()
    // The disclosure grows only after the tick that changed its open state.
    height += 120
    resize()
    expect(box.scrollTop).toBe(200)
    let finish!: (response: Response) => void
    const pending = new Promise<Response>((resolve) => {
      finish = resolve
    })
    request
      .mockResolvedValueOnce(Response.json({ text: 'first input', truncated: false }))
      .mockReturnValueOnce(pending)
    const previous = wrapper.get('[data-transcript-entry="a"]')
    await previous.get('button').trigger('click')
    await flushPromises()
    expect(previous.get('pre').text()).toBe('first input')
    const selected = wrapper.get('[data-transcript-entry="b"] button')
    let start = 270
    vi.spyOn(selected.element, 'getBoundingClientRect').mockImplementation(
      () => new DOMRect(0, start - box.scrollTop, 100, 30),
    )
    request
      .mockResolvedValueOnce(Response.json({ text: 'input', truncated: false }))
      .mockResolvedValueOnce(Response.json({ text: 'output', truncated: false }))
    await selected.trigger('click')
    await flushPromises()
    height += 100
    resize()
    expect(box.scrollTop).toBe(200)
    // The previous call's output grows above the selection before the next resize callback.
    start += 48
    height += 48
    finish(Response.json({ text: 'first output', truncated: false }))
    await flushPromises()
    expect(previous.text()).toContain('first output')
    expect(selected.element.getBoundingClientRect().top).toBe(70)
    resize()
    expect(selected.element.getBoundingClientRect().top).toBe(70)
    box.scrollTop = 170
    await region.trigger('scroll')
    height += 40
    resize()
    expect(box.scrollTop).toBe(170)
    const jump = wrapper
      .findAll('button')
      .find((button) => button.attributes('aria-label') === 'Go to latest')
    expect(jump).toBeDefined()
    await jump?.trigger('click')
    height += 60
    resize()
    expect(box.scrollTop).toBe(height)
  } finally {
    wrapper.unmount()
  }
})

it('folds runs with results, preserving errors, messages, child links and pending calls', async () => {
  const { wrapper, request } = await open([
    ...pair('a'),
    ...pair('b', 'Search', 'ok'),
    ...pair('c'),
    ...pair('d', 'Build', 'error'),
    ...pair('e', 'Read', 'ok'),
    ...pair('f', 'Read', 'ok'),
    { id: 'answer', kind: 'assistant', text: 'I found the missing field.' },
    ...pair('1'),
    { id: 'review', kind: 'subagent', name: 'Review', child: { ...target, agent_id: 'another' } },
    ...pair('2'),
    pair('3')[0],
    ...pair('4'),
  ])
  try {
    const groups = wrapper.findAll('[data-transcript-group]')
    expect(groups).toHaveLength(2)
    const [first, second] = groups.map((group) => group.get('button'))
    expect(first.attributes('aria-expanded')).toBe('false')
    expect(first.text()).toContain('Calls (3)')
    expect(first.text()).toContain('exec')
    expect(first.text()).toContain('Search')
    expect(second.text()).toContain('Calls (2)')
    expect(second.text()).toContain('Read')
    expect(wrapper.get('[data-transcript-entry="d"]').text()).toContain('Failed')
    expect(wrapper.get('[data-transcript-entry="answer"]').text()).toContain(
      'I found the missing field.',
    )
    await wrapper.get('[data-transcript-entry="review"] button').trigger('click')
    expect(wrapper.emitted('child')?.[0][0]).toEqual({ ...target, agent_id: 'another' })
    expect(
      wrapper.get('[data-transcript-entry="3"] [data-dimension]').attributes('data-state'),
    ).toBe('unknown')
    await first.trigger('click')
    expect(first.attributes('aria-expanded')).toBe('true')
    expect(second.attributes('aria-expanded')).toBe('false')
    const calls = groups[0].findAll('[data-transcript-entry]')
    expect(calls.map((call) => call.attributes('data-transcript-entry'))).toEqual(['a', 'b', 'c'])
    expect(calls.map((call) => call.get('[data-dimension]').attributes('data-state'))).toEqual([
      'received',
      'ok',
      'received',
    ])
    expect(request).toHaveBeenCalledTimes(1)
    request
      .mockResolvedValueOnce(Response.json({ text: 'needle', truncated: false }))
      .mockResolvedValueOnce(Response.json({ text: 'found', truncated: false }))
    await calls[1].get('button').trigger('click')
    await flushPromises()
    expect(groups[0].findAll('pre').map((field) => field.text())).toEqual(['needle', 'found'])
    expect(
      request.mock.calls
        .slice(1)
        .map(([url]) => new URL(String(url), 'https://example.test').searchParams.get('detail')),
    ).toEqual(['b', 'b-log'])
  } finally {
    wrapper.unmount()
  }
})

it('keeps an open call in place when its result and more calls arrive', async () => {
  vi.useFakeTimers()
  const [call, result] = pair('c')
  const { wrapper, request } = await open([...pair('a'), ...pair('b'), call], true)
  try {
    const group = wrapper.get('[data-transcript-group] button')
    await group.trigger('click')
    request
      .mockResolvedValueOnce(Response.json({ text: 'selected input', truncated: false }))
      .mockResolvedValueOnce(turn([result, ...pair('d'), ...pair('e')]))
    const selected = wrapper.get('[data-transcript-entry="c"]')
    await selected.get('button').trigger('click')
    await flushPromises()
    await vi.advanceTimersByTimeAsync(3100)
    await flushPromises()
    expect(wrapper.findAll('[data-transcript-group]')).toHaveLength(2)
    expect(group.attributes('aria-expanded')).toBe('true')
    expect(wrapper.get('[data-transcript-entry="c"]').element).toBe(selected.element)
    expect(selected.get('pre').text()).toBe('selected input')
    expect(selected.get('button').attributes('aria-expanded')).toBe('true')
    expect(selected.attributes('data-transcript-result')).toBe('c-result')
    expect(request).toHaveBeenCalledTimes(3)
  } finally {
    wrapper.unmount()
  }
})

it('stops automatic paging when a folded run grows in place and keeps earlier calls reachable', async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(turn([...pair('d'), ...pair('e')], false, 'middle'))
    .mockResolvedValueOnce(turn([...pair('b'), ...pair('c')], false, 'start'))
    .mockResolvedValueOnce(
      turn([{ id: 'first', kind: 'user', text: 'Inspect export' }, ...pair('a')]),
    )
  vi.stubGlobal('fetch', request)
  const wrapper = mount(TranscriptConversation, {
    props: { target, active: false },
    global: { plugins: [i18n] },
  })
  try {
    const region = wrapper.get('[role="region"]')
    Object.defineProperty(region.element, 'clientHeight', { value: 400 })
    await wrapper.setProps({ active: true })
    await flushPromises()
    expect(request).toHaveBeenCalledTimes(2)
    const group = wrapper.get('[data-transcript-group] button')
    expect(group.text()).toContain('Calls (4)')
    const earlier = wrapper.get('button')
    expect(earlier.text()).toBe('Load earlier entries')
    await group.trigger('click')
    await earlier.trigger('click')
    await flushPromises()
    expect(request).toHaveBeenCalledTimes(3)
    expect(wrapper.get('[data-transcript-entry="first"]').text()).toContain('Inspect export')
    expect(group.attributes('aria-expanded')).toBe('true')
    expect(group.text()).toContain('Calls (5)')
  } finally {
    wrapper.unmount()
  }
})

function link(id: string, agent = id) {
  return { id, kind: 'subagent', name: agent, child: { ...target, agent_id: agent } }
}

it('counts repeated links in order, apart from calls, unique branches and substantive entries', async () => {
  const { wrapper } = await open([
    ...pair('a'),
    ...pair('b'),
    link('first', 'Review'),
    link('again', 'Review'),
    link('last', 'Verify'),
    { ...link('text'), text: 'Keep this visible' },
    { ...link('failed'), status: 'error' },
    { ...link('ok'), status: 'ok' },
    { ...link('more'), detail_token: 'more' },
    { ...link('cut'), truncated: true },
    link('single'),
  ])
  try {
    expect(wrapper.get('.transcript-children button').text()).toContain('Subagents (8)')
    const groups = wrapper.findAll('[data-transcript-group]')
    expect(groups).toHaveLength(2)
    expect(groups[0].get('button').text()).toContain('Calls (2)')
    const summary = groups[1].get('button')
    expect(summary.text()).toContain('Conversation links (3)')
    expect(summary.text()).toContain('Review … Verify')
    expect(wrapper.get('[data-transcript-entry="text"]').text()).toContain('Keep this visible')
    await summary.trigger('click')
    const rows = groups[1].findAll('[data-transcript-entry]')
    expect(rows.map((row) => row.attributes('data-transcript-entry'))).toEqual([
      'first',
      'again',
      'last',
    ])
    const trigger = rows[1].get('button')
    await trigger.trigger('click')
    expect(wrapper.emitted('child')?.[0]).toEqual([link('again', 'Review').child, trigger.element])
  } finally {
    wrapper.unmount()
  }
})

it.each(['focusin', 'click'])(
  'keeps a single link after %s as the next link arrives',
  async (event) => {
    vi.useFakeTimers()
    const { wrapper, request } = await open([link('first')], true)
    try {
      const trigger = wrapper.get('[data-transcript-entry="first"] button')
      await trigger.trigger(event)
      request.mockResolvedValueOnce(turn([link('next')]))
      await vi.advanceTimersByTimeAsync(3100)
      await flushPromises()
      expect(wrapper.get('[data-transcript-entry="next"]').text()).toContain('next')
      expect(wrapper.get('[data-transcript-entry="first"] button').element).toBe(trigger.element)
      expect(wrapper.find('[data-transcript-group]').exists()).toBe(false)
    } finally {
      wrapper.unmount()
    }
  },
)

it('preserves the open links and their anchor when prepending earlier mentions', async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(turn([link('second'), link('third')], false, 'older'))
    .mockResolvedValueOnce(turn([link('first')]))
  vi.stubGlobal('fetch', request)
  const wrapper = mount(TranscriptConversation, {
    props: { target, active: true },
    global: { plugins: [i18n] },
  })
  try {
    await flushPromises()
    const group = wrapper.get('[data-transcript-group="second"] button')
    await group.trigger('click')
    const region = wrapper.get('[role="region"]')
    Object.defineProperty(region.element, 'clientHeight', { value: 400 })
    await region.trigger('scroll')
    await flushPromises()
    expect(wrapper.get('[data-transcript-group="second"] button').element).toBe(group.element)
    expect(group.attributes('aria-expanded')).toBe('true')
    expect(group.text()).toContain('first … third')
  } finally {
    wrapper.unmount()
  }
})
