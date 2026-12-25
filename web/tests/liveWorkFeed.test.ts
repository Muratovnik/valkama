/**
 * The shell's own live-work stream and its handover to a space's stream. At the start the
 * shell opens `view=live` before it knows what it shows, so the list of work going on now
 * does not wait for a large space's read, and closes it only once the space's stream has
 * delivered its own frame; after that, a tab holds one stream again.
 */
import { createPinia, setActivePinia } from 'pinia'
import { effectScope, nextTick, ref } from 'vue'

import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'

import { useLiveWorkFeed } from '@/app/composables/useLiveWorkFeed.ts'

import { usePlanningSubscription } from '@/pages/planning/composables/usePlanningSubscription.ts'

import type { LiveFrame } from '@/shared/api/liveFrameModel.ts'
import { FADING_MS, useLiveWorkStore } from '@/shared/stores/liveWorkStore.ts'

import { spaceRef } from './browser/planningFixtures.ts'
import { busyFrame, liveFrame, liveRow, liveSession, liveSpace } from './support/liveFrame.ts'
import { withSecurityBootstrap } from './support/request.ts'

const sources: Source[] = []
class Source extends EventTarget {
  closed = false
  close = vi.fn(() => {
    this.closed = true
  })
  constructor(readonly url: string) {
    super()
    sources.push(this)
  }
}
const open = () => sources.filter((source) => !source.closed)

beforeEach(() => {
  setActivePinia(createPinia())
  vi.stubGlobal('EventSource', Source)
  sources.length = 0
})

afterEach(() => {
  vi.unstubAllGlobals()
})

/** The shell as the feed reads it, starting where nothing is known yet. */
function shell(initial: { document?: boolean } = {}) {
  const page = {
    document: ref(initial.document ?? false),
    known: ref(false),
    spaceStream: ref(false),
  }
  const scope = effectScope()
  const feed = scope.run(() =>
    useLiveWorkFeed({
      known: () => page.known.value,
      shell: () => !page.document.value,
      spaceStream: () => page.spaceStream.value,
    }),
  )
  return { ...page, feed, stop: () => scope.stop() }
}

it('shows the parent’s request in standalone sessions while the item still counts its agents', () => {
  const store = useLiveWorkStore()
  const session = liveSession('one', { state: 'working', agents: 1 })
  const elsewhere = liveSession('two', { state: 'working', agents: 1 })
  const row = liveRow('MAIN-1', { state: 'working', agents: 1 })
  const turn = { state: 'waiting', wait_reason: 'permission', since: session.since } as const
  store.accept({
    ...liveFrame([liveSpace('MAIN', [row], { sessions: [session] })], [elsewhere]),
    turns: { one: turn, two: turn },
  })
  expect(store.spaces[0].rows[0].state).toBe('working')
  expect(store.spaces[0].sessions[0]).toMatchObject({ ...turn, asks: true, agents: 1 })
  expect(store.elsewhere[0]).toMatchObject({ ...turn, asks: true, agents: 1 })
})

it('withdraws what a session does on connection loss and says it anew by the next frame', async () => {
  const page = shell()
  await nextTick()
  const [source] = sources
  const since = '2026-11-01T09:00:00Z'
  const session = '00000000-0000-4000-8000-000000000101'
  const send = (state: string) => {
    const data = JSON.stringify({ ...busyFrame(), turns: { [session]: { state, since } } })
    source.dispatchEvent(new MessageEvent('live', { data }))
  }
  send('working')
  expect(page.feed?.doing(session)).toEqual({ state: 'working', since, agents: 2 })
  source.dispatchEvent(new Event('error'))
  expect(page.feed?.doing(session)).toBeNull()
  send('waiting')
  expect(page.feed?.doing(session)).toEqual({ state: 'agents', since, agents: 2 })
  // A frame with no turns leaves the session to its record in it.
  source.dispatchEvent(new MessageEvent('live', { data: JSON.stringify(busyFrame()) }))
  expect(page.feed?.doing(session)).toEqual({ state: 'working', since, agents: 2 })
  page.stop()
})

it('opens the live view as the shell starts and closes it once the space stream delivered', async () => {
  const page = shell()
  await nextTick()
  // Before the route, the module list or the projects are known.
  expect(open().map((source) => source.url)).toEqual(['/api/events?view=live&turns=1'])
  const [early] = sources
  early.dispatchEvent(new MessageEvent('live', { data: JSON.stringify(busyFrame()) }))
  expect(useLiveWorkStore().frame).toEqual(busyFrame())
  // The shell learns it shows a space, whose stream opens after the space's read.
  page.known.value = true
  page.spaceStream.value = true
  await nextTick()
  // Open until the space's stream has its own frame: the list is never without a source.
  expect(early.closed).toBe(false)
  useLiveWorkStore().acceptFromSpace(busyFrame())
  await nextTick()
  expect(early.close).toHaveBeenCalledOnce()
  expect(open()).toEqual([])
  // The frame it brought stays: the space's stream replaces it, nothing blanks it.
  expect(useLiveWorkStore().frame).toEqual(busyFrame())
  page.stop()
})

it('does not open the live view again when the space stream drops and comes back', async () => {
  const page = shell()
  page.known.value = true
  page.spaceStream.value = true
  await nextTick()
  useLiveWorkStore().acceptFromSpace(busyFrame())
  await nextTick()
  expect(open()).toEqual([])
  // A dropped space stream keeps its place as the tab's stream while it reconnects, and
  // the frame its return brings says nothing new to the shell.
  useLiveWorkStore().acceptFromSpace(busyFrame())
  await nextTick()
  expect(sources).toHaveLength(1)
  // A page with no space stream still has the live view, as it always had.
  page.spaceStream.value = false
  await nextTick()
  expect(open().map((source) => source.url)).toEqual(['/api/events?view=live&turns=1'])
  expect(sources).toHaveLength(2)
  page.stop()
})

it('keeps the start’s stream as the page’s own when the page has no space stream', async () => {
  const page = shell()
  await nextTick()
  const [early] = sources
  page.known.value = true
  await nextTick()
  // The same stream, neither closed nor opened again.
  expect(sources).toEqual([early])
  expect(early.closed).toBe(false)
  // Moving to a space later closes it as that page's stream always closed: when the space's
  // stream opens. The start is over, so there is no wait for its frame.
  page.spaceStream.value = true
  await nextTick()
  expect(early.closed).toBe(true)
  page.stop()
})

it('opens nothing on a document page, which has no rail', async () => {
  const page = shell({ document: true })
  page.known.value = true
  await nextTick()
  expect(sources).toEqual([])
  page.stop()
})

function show(source: Source, frame: LiveFrame) {
  source.dispatchEvent(new MessageEvent('live', { data: JSON.stringify(frame) }))
}

const work = (pinned: boolean, title = 'Budget') =>
  liveFrame([liveSpace('MAIN', [liveRow('MAIN-1', { pinned, title, state: 'working' })])])

function pendingPins() {
  const replies: ((value: Response) => void)[] = []
  const post = vi.fn<typeof fetch>(
    () =>
      new Promise<Response>((resolve) => {
        replies.push(resolve)
      }),
  )
  vi.stubGlobal('fetch', withSecurityBootstrap(post))
  return {
    post,
    reply: (index: number, frame: LiveFrame) => replies[index](new Response(JSON.stringify(frame))),
  }
}

it.each(['shell', 'planning', 'handover'])(
  'rereads only the %s stream when a pin reply races a later frame',
  async (owner) => {
    const page = shell()
    onTestFinished(page.stop)
    page.known.value = true
    page.spaceStream.value = owner !== 'shell'
    const scope = effectScope()
    onTestFinished(() => scope.stop())
    if (owner !== 'shell')
      scope.run(() =>
        usePlanningSubscription(ref(spaceRef), vi.fn(), vi.fn(), () => 'a'.repeat(64)),
      )
    const original = owner === 'shell' ? sources[0] : sources[1]
    const feed = owner === 'handover' ? sources[0] : original
    show(feed, work(false))
    await nextTick()
    expect(open()).toEqual(feed === original ? [original] : [feed, original])
    const store = useLiveWorkStore()
    const { post, reply } = pendingPins()
    const pending = store.pin('MAIN-1', true)
    await flushPromises()
    // Another tab unpinned the item and renamed it before our POST answer arrived.
    const newer = work(false, 'Newer')
    show(feed, newer)
    reply(0, work(true))
    await pending
    await nextTick()
    expect(store.frame).toEqual(newer)
    expect(original.closed).toBe(true)
    expect(open().map((source) => source.url)).toEqual([original.url])
    const [replacement] = open()
    const latest = work(false, 'Latest')
    show(replacement, latest)
    show(original, work(true))
    if (feed !== original) show(feed, work(true))
    await nextTick()
    expect(store.frame).toEqual(latest)
    expect(open()).toEqual([replacement])
    expect(post).toHaveBeenCalledOnce()
  },
)

it('checks an unobserved pin once, even if another tab restored the first frame between stream samples', async () => {
  const page = shell()
  onTestFinished(page.stop)
  const [first] = open()
  show(first, work(false))
  const store = useLiveWorkStore()
  const { post, reply } = pendingPins()
  const pending = store.pin('MAIN-1', true)
  await flushPromises()
  reply(0, work(true))
  await pending
  await nextTick()
  expect(store.pinned('MAIN-1')).toBe(true)
  expect(first.closed).toBe(true)
  expect(open()).toHaveLength(1)
  show(open()[0], work(false))
  await nextTick()
  expect(store.pinned('MAIN-1')).toBe(false)
  expect(sources).toHaveLength(2)
  expect(post).toHaveBeenCalledOnce()
})

it('orders pin writes and keeps the subscription when it already delivered both answers', async () => {
  const page = shell()
  onTestFinished(page.stop)
  const [stream] = open()
  show(stream, work(false))
  const store = useLiveWorkStore()
  const { post, reply } = pendingPins()
  const first = store.pin('MAIN-1', true)
  const second = store.pin('MAIN-1', false)
  await flushPromises()
  expect(post).toHaveBeenCalledOnce()
  show(stream, work(true))
  reply(0, work(true))
  await first
  await flushPromises()
  expect(post).toHaveBeenCalledTimes(2)
  show(stream, work(false))
  reply(1, work(false))
  await second
  await nextTick()
  expect(store.pinned('MAIN-1')).toBe(false)
  expect(sources).toEqual([stream])
  expect(stream.closed).toBe(false)
})

it('continues queued writes after a refusal without restarting a healthy stream', async () => {
  const page = shell()
  onTestFinished(page.stop)
  const [stream] = open()
  show(stream, work(false))
  const store = useLiveWorkStore()
  const { post, reply } = pendingPins()
  post.mockResolvedValueOnce(
    new Response(JSON.stringify({ error: { code: 'bad_request', message: 'Rejected' } }), {
      status: 400,
    }),
  )
  const first = store.pin('MAIN-1', true)
  const second = store.pin('MAIN-1', false)
  await expect(first).rejects.toThrow()
  await flushPromises()
  expect(post).toHaveBeenCalledTimes(2)
  reply(0, work(false))
  await second
  await nextTick()
  expect(open()).toEqual([stream])
  expect(sources).toHaveLength(1)
})

it('expires a batch together without removing a later departure of the same item', () => {
  vi.useFakeTimers()
  onTestFinished(() => {
    vi.useRealTimers()
  })
  const store = useLiveWorkStore()
  const rows = Array.from({ length: 80 }, (_, i) => liveRow(`MAIN-${i + 1}`, { state: 'working' }))
  const shown = () => store.spaces[0].rows.map((entry) => entry.reference)
  const first = liveFrame([liveSpace('MAIN', rows)])
  const last = liveFrame([liveSpace('MAIN', [rows[79], rows[0]])])
  store.accept(first)
  store.hold('MAIN-22', true)
  const timers = vi.getTimerCount()
  store.accept(last)
  expect(shown()).toEqual(['MAIN-80', ...rows.slice(0, 79).map((entry) => entry.reference)])
  expect(vi.getTimerCount() - timers).toBe(1)
  vi.advanceTimersByTime(10)
  store.accept(liveFrame([liveSpace('MAIN', [rows[79], rows[0], rows[2]])]))
  store.accept(last)
  vi.advanceTimersByTime(FADING_MS - 10)
  expect(shown()).toEqual(['MAIN-80', 'MAIN-1', 'MAIN-3', 'MAIN-22'])
  vi.advanceTimersByTime(10)
  expect(shown()).toEqual(['MAIN-80', 'MAIN-1', 'MAIN-22'])
  store.hold('MAIN-22', false)
  expect(shown()).toEqual(['MAIN-80', 'MAIN-1'])
})
