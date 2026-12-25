/**
 * The Analytics page's shared reads. The oracle is the requirement: a usage read asked again for
 * the view on show — while the first is in flight, or once it was answered — is one request, and
 * every reader takes the same answer; a new view or a refresh asks anew, as of a new moment; a
 * reader that stops waiting stops nobody else, and a request nobody waits for is dropped; a read
 * that failed is asked again.
 */
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'

import { createPinia } from 'pinia'
import { createApp, effectScope } from 'vue'

import { useQueryCache } from '@pinia/colada'
import { afterEach, beforeEach, describe, test, vi } from 'vitest'

import { createSharedUsage } from '@/pages/analytics/composables/useSharedUsage.ts'

import type { UsageDimension, UsageQuery } from '@/shared/api/analyticsApi.ts'
import { knownSession } from '@/shared/lib/sessionNames.ts'

import { usageAnswer } from './fixtures/analytics.ts'
import { deferred } from './fixtures/workItem.ts'
import { namedSession, sessionNamesAnswer } from './support/sessionNames.ts'

/** A request the stand-in holds until the test answers it, with the signal it was asked with. */
interface Asked {
  signal: AbortSignal | undefined
  url: string
  answer: (status?: number) => void
}

/** The server, as a list of what was asked; each request waits for the test to answer it. */
function server() {
  const asked: Asked[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(
      (input, init) =>
        new Promise<Response>((resolve, reject) => {
          assert.ok(typeof input === 'string')
          const query = new URL(input, 'http://127.0.0.1').searchParams
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('aborted', 'AbortError'))
          })
          asked.push({
            url: input,
            signal: init?.signal ?? undefined,
            answer: (status = 200) => {
              const body = usageAnswer({
                before: query.get('compare') === 'true' ? [] : null,
                days: 1,
                first: new Date(2026, 10, 9),
                groupBy: [],
                stretches: [],
              })
              resolve(
                new Response(status === 200 ? JSON.stringify(body) : '{}', {
                  status,
                  headers: { 'Content-Type': 'application/json' },
                }),
              )
            },
          })
        }),
    ),
  )
  return asked
}

const query = (by: UsageDimension): UsageQuery => ({
  from: '2026-11-09',
  to: '2026-11-11T11:30:00.000Z',
  utcOffset: 180,
  groupBy: [by],
  filters: {},
  compare: false,
})

/** Lets every answer in flight reach its readers. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

beforeEach(() => {
  createApp({}).use(createPinia())
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the shared reads of the Analytics page', () => {
  test('ask once for a read asked twice while it is in flight, and both take its answer', async () => {
    const asked = server()
    const shared = createSharedUsage(() => 'week')
    const first = shared.read(query('model'))
    const second = shared.read(query('model'))
    await settle()
    assert.equal(asked.length, 1)
    asked[0]?.answer()
    assert.equal(await first, await second)
  })

  test('ask nothing for a read the view has an answer to, and ask another read', async () => {
    const asked = server()
    const shared = createSharedUsage(() => 'week')
    const first = shared.read(query('model'))
    await settle()
    asked[0]?.answer()
    const answer = await first
    assert.equal(await shared.read(query('model')), answer)
    assert.equal(asked.length, 1)
    void shared.read(query('role'))
    await settle()
    assert.equal(asked.length, 2)
    assert.match(asked[1]?.url ?? '', /group_by=role/u)
  })

  test('ask anew, as of a new moment, for another view or after a refresh', async () => {
    const asked = server()
    let view = 'week'
    let tick = 0
    const shared = createSharedUsage(
      () => view,
      () => new Date(2026, 10, 11, 14, 30, tick++),
    )
    const moment = shared.now()
    assert.equal(shared.now(), moment)
    const first = shared.read(query('model'))
    await settle()
    asked[0]?.answer()
    await first

    view = 'weeks4'
    assert.notEqual(shared.now(), moment)
    void shared.read(query('model'))
    await settle()
    assert.equal(asked.length, 2)
    asked[1]?.answer()
    await settle()

    const before = shared.now()
    shared.renew()
    assert.notEqual(shared.now(), before)
    void shared.read(query('model'))
    await settle()
    assert.equal(asked.length, 3)
  })

  test('let a reader stop waiting without stopping the others, and drop a request nobody waits for', async () => {
    const asked = server()
    const shared = createSharedUsage(() => 'week')
    const leaving = new AbortController()
    const left = shared.read(query('model'), leaving.signal)
    const remaining = new AbortController()
    const staying = shared.read(query('model'), remaining.signal)
    await settle()
    const reason = new Error('left the tile')
    leaving.abort(reason)
    await assert.rejects(left, (error) => error === reason)
    assert.equal(getEventListeners(leaving.signal, 'abort').length, 0)
    assert.equal(asked[0]?.signal?.aborted, false)
    asked[0]?.answer()
    const kept = await staying
    assert.equal(getEventListeners(remaining.signal, 'abort').length, 0)
    assert.equal(kept.period.step, 'day')

    const alone = new AbortController()
    const dropped = shared.read(query('role'), alone.signal)
    await settle()
    alone.abort()
    const replacement = shared.read(query('role'))
    const stopped = asked[1]?.signal?.aborted
    await assert.rejects(dropped)
    assert.equal(stopped, true)
    await settle()
    assert.equal(asked.length, 3)
    asked[2]?.answer()
    assert.equal(await replacement, await shared.read(query('role')))
  })

  test('closing one page releases even its previous reads, leaving another page untouched', async () => {
    const asked = server()
    const page = effectScope()
    const first = page.run(() => createSharedUsage(() => 'week'))
    assert.ok(first)
    const other = createSharedUsage(() => 'week')
    const current = query('model')
    const pending = first.read(current)
    const outcome = Promise.allSettled([pending])
    first.renew()
    const renewed = first.read(current)
    const separate = other.read(current)
    await settle()
    assert.equal(asked.length, 3)
    asked[1]?.answer()
    await renewed
    page.stop()
    assert.equal(asked[0]?.signal?.aborted, true)
    assert.equal(asked[2]?.signal?.aborted, false)
    asked[2]?.answer()
    const [closed] = await outcome
    assert.equal(closed.status, 'rejected')
    assert.equal(await separate, other.peek(current))
    assert.equal(useQueryCache().getEntries().length, 1)
  })

  test('ask again for a read that failed', async () => {
    const asked = server()
    const shared = createSharedUsage(() => 'week')
    const failing = shared.read(query('model'))
    await settle()
    asked[0]?.answer(500)
    await assert.rejects(failing)
    void shared.read(query('model'))
    await settle()
    assert.equal(asked.length, 2)
  })

  test('hold a read until its turn, and send at once what the section on show asks', async () => {
    const asked = server()
    const turned = deferred<void>()
    const shared = createSharedUsage(
      () => 'week',
      undefined,
      undefined,
      () => turned.promise,
    )
    const names = () =>
      asked.map(({ url }) => new URL(url, 'http://127.0.0.1').searchParams.get('group_by'))
    const tile = shared.read(query('model'))
    void shared.read(query('role'))
    const left = new AbortController()
    const leaving = shared.read(query('effort'), left.signal)
    await settle()
    assert.deepEqual(names(), [])

    // The section's own read goes at once, and takes along the same one that waited.
    void shared.read(query('project'), undefined, 'high')
    const same = shared.read(query('model'), undefined, 'high')
    await settle()
    assert.equal(asked.length, 2)
    assert.deepEqual(new Set(names()), new Set(['model', 'project']))
    for (const read of asked) read.answer()
    assert.equal(await tile, await same)

    left.abort()
    await assert.rejects(leaving)
    turned.resolve()
    await settle()
    assert.deepEqual(names().slice(2), ['role'])
  })

  test('share the current period with a tile without giving it the comparison', async () => {
    const asked = server()
    const shared = createSharedUsage(() => 'custom')
    const current = query('environment')
    const both = { ...current, compare: true }
    const main = shared.read(both)
    const tile = shared.read(current)
    await settle()
    assert.equal(asked.length, 1)
    asked[0]?.answer()
    const full = await main
    assert.ok(full.comparison)
    const expected = { ...full, comparison: null }
    assert.deepEqual(await tile, expected)
    assert.deepEqual(shared.peek(current), expected)
    assert.deepEqual(await shared.read(current), expected)
    assert.equal(shared.peek(both), full)
    assert.equal(asked.length, 1)
  })

  test('use an answered comparison only for its own period, scope and filters', async () => {
    const asked = server()
    let space = 'a'
    const shared = createSharedUsage(
      () => space,
      undefined,
      () => space,
    )
    const current = query('work_item')
    const main = shared.read({ ...current, compare: true })
    await settle()
    asked[0]?.answer()
    const usage = await main
    assert.deepEqual(shared.peek(current), { ...usage, comparison: null })
    const cached = await shared.read(current)
    assert.equal(cached.comparison, null)
    assert.equal(shared.peek({ ...current, step: 'hour' }), undefined)
    assert.equal(shared.peek({ ...current, filters: { model: ['other'] } }), undefined)
    assert.equal(shared.peek({ ...current, from: '2026-11-08' }), undefined)
    space = 'b'
    assert.equal(shared.peek(current), undefined)
    const tile = shared.read(current)
    const next = shared.read({ ...current, compare: true })
    await settle()
    assert.equal(asked.length, 3)
    asked[1]?.answer()
    asked[2]?.answer()
    const [plain, compared] = await Promise.all([tile, next])
    assert.equal(plain.comparison, null)
    assert.ok(compared.comparison)
  })

  test('ask once without comparison if the combined read fails while tiles still wait', async () => {
    const asked = server()
    const shared = createSharedUsage(() => 'custom')
    const current = query('model')
    const both = { ...current, compare: true }
    const main = shared.read(both)
    const first = shared.read(current)
    const second = shared.read(current)
    await settle()
    assert.equal(asked.length, 1)
    asked[0]?.answer(500)
    await assert.rejects(main)
    await settle()
    assert.equal(asked.length, 2)
    assert.doesNotMatch(asked[1]?.url ?? '', /compare/u)
    asked[1]?.answer()
    assert.equal(await first, await second)
    assert.equal(shared.peek(both), undefined)
    assert.equal(shared.peek(current)?.comparison, null)
  })

  test('a waiting tile keeps the read alive only until its last reader leaves', async () => {
    const asked = server()
    const shared = createSharedUsage(() => 'custom')
    const current = query('model')
    const page = new AbortController()
    const tile = new AbortController()
    const main = shared.read({ ...current, compare: true }, page.signal)
    const waiting = shared.read(current, tile.signal)
    await settle()
    page.abort()
    await assert.rejects(main)
    assert.equal(asked[0]?.signal?.aborted, false)
    tile.abort()
    const replacement = shared.read({ ...current, compare: true })
    const stopped = asked[0]?.signal?.aborted
    await assert.rejects(waiting)
    assert.equal(stopped, true)
    await assert.rejects(shared.read(current, tile.signal))
    await settle()
    assert.equal(asked.length, 2)
    assert.equal(shared.peek(current), undefined)
    asked[1]?.answer()
    const fresh = await replacement
    assert.ok(fresh.comparison)
  })

  test('a late answer stays with the reader who asked before refresh', async () => {
    const asked = server()
    const shared = createSharedUsage(() => 'week')
    const current = query('model')
    const old = shared.read(current)
    shared.renew()
    const latest = shared.read(current)
    await settle()
    assert.equal(asked.length, 2)
    asked[1]?.answer()
    const fresh = await latest
    asked[0]?.answer()
    assert.notEqual(await old, fresh)
    assert.equal(shared.peek(current), fresh)
    assert.equal(await shared.read(current), fresh)
    assert.equal(asked.length, 2)
  })

  test('an answer that tells sessions apart is handed on with their names in hand', async () => {
    const session = '01a29a4e-67c5-7000-8000-000000000031'
    const usage = usageAnswer({
      before: null,
      days: 1,
      first: new Date(2026, 10, 9),
      groupBy: ['executor'],
      stretches: [
        { day: 0, group: { executor: { id: session, unknown: false } }, spend: { seconds: 60 } },
      ],
    })
    const named = deferred<undefined>()
    vi.stubGlobal('fetch', async (url: string) => {
      if (!url.startsWith('/api/planning/sessions')) return Response.json(usage)
      await named.promise
      return sessionNamesAnswer([namedSession(session, { title: 'Harvest plan' })])
    })
    let handed = false
    const answer = createSharedUsage(() => 'week').read(query('executor'))
    void answer.then(() => (handed = true))
    await settle()
    await settle()
    assert.equal(handed, false)
    named.resolve(undefined)
    await answer
    assert.equal(knownSession(session)?.title, 'Harvest plan')
  })

  test('do not ask for the failed period again after refresh', async () => {
    const asked = server()
    const shared = createSharedUsage(() => 'custom')
    const current = query('work_item')
    const main = shared.read({ ...current, compare: true })
    const waiting = shared.read(current)
    await settle()
    assert.equal(asked.length, 1)
    shared.renew()
    const latest = shared.read(current)
    asked[0]?.answer(500)
    await Promise.all([assert.rejects(main), assert.rejects(waiting)])
    await settle()
    assert.equal(asked.length, 2)
    asked[1]?.answer()
    const fresh = await latest
    assert.equal(shared.peek(current), fresh)
  })
})
