/**
 * The shell's own live-work stream and its handover to a space's stream. At the start the
 * shell opens `view=live` before it knows what it shows, so the list of work going on now
 * does not wait for a large space's read, and closes it only once the space's stream has
 * delivered its own frame; after that, a tab holds one stream again.
 */
import { createPinia, setActivePinia } from 'pinia'
import { effectScope, nextTick, ref } from 'vue'

import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { useLiveWorkFeed } from '@/app/composables/useLiveWorkFeed.ts'

import { useLiveWorkStore } from '@/shared/stores/liveWorkStore.ts'

import { busyFrame, liveFrame, liveRow, liveSession, liveSpace } from './support/liveFrame.ts'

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

it('withdraws a session’s own turn on connection loss and replaces it on the next frame', async () => {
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
  expect(page.feed?.turn(session)).toEqual({ state: 'working', since })
  source.dispatchEvent(new Event('error'))
  expect(page.feed?.turn(session)).toBeUndefined()
  send('waiting')
  expect(page.feed?.turn(session)).toEqual({ state: 'waiting', since })
  source.dispatchEvent(new MessageEvent('live', { data: JSON.stringify(busyFrame()) }))
  expect(page.feed?.turn(session)).toBeUndefined()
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
