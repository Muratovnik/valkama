/**
 * One request for each usage read the Analytics page asks more than once for the view on show.
 *
 * The page, the overview's cards and the rail's tiles each ask for what they show, and several
 * of them ask the same thing: the period by task, by account, by model. Here every one of those
 * reads is asked once. A read asked again while the first is in flight follows it, and one asked
 * again once it was answered takes that answer, so long as the view is the one it was asked for.
 *
 * Every read carries the page's space (`UsageScope`), so whatever part of the page asks it, its
 * answer is the space's work; a read of the quota's windows is no read of the page and has none.
 *
 * The view an answer belongs to is its period, its filters and its scope: a change of any of them,
 * or a refresh (`renew`), forgets every answer, so nothing asked after it is served from before
 * it. A section or a measure is no new view. A preset period runs to «now», and every read of a
 * view takes the same moment for it (`now`), the one its first read took: otherwise each would
 * name a different millisecond, and none would be the same read as another.
 *
 * A reader that stops waiting stops only itself; the request goes on while anyone else waits for
 * it, and is dropped once nobody does. A read that fails is forgotten, so asking again asks again.
 * Where the section on show reads an answer of its own, the page's reads wait for it (`turn`, of
 * `useReadTurns`). A read that section asks itself says so (`priority` high): it goes at once, and
 * takes along the same read another part asked before it and which still waits.
 * An answer already in hand can be taken at once (`peek`), so a part that finds its read answered
 * draws it in the same update as the answer it belongs to, with no wait between.
 */
import { inject, provide, shallowRef, toRaw } from 'vue'
import type { InjectionKey, ShallowRef } from 'vue'

import { until } from '@vueuse/core'

import type { AnalyticsView } from '@/shared/api/analyticsAddress.ts'
import { fetchUsage, usageParameters } from '@/shared/api/analyticsApi.ts'
import type { ReadInit, Usage, UsageFilters, UsageQuery } from '@/shared/api/analyticsApi.ts'
import { createViewQueries } from '@/shared/api/viewQueries.ts'
import { sessionNamesInHand } from '@/shared/lib/sessionNames.ts'

/**
 * What the context strip narrows the page to: a space by its key, and a project in it. Both are
 * null at the top.
 */
export interface UsageScope {
  projectId: string | null
  space: string | null
}

/** The filter of a scope alone: its project, or nothing in a whole space and at the top. */
export const scopeFilters = (scope: UsageScope): UsageFilters =>
  scope.projectId ? { project: [scope.projectId] } : {}

export interface SharedUsage {
  /** The exact request, including the space supplied by the page. */
  key: (query: UsageQuery) => string
  /** The moment the view on show is read as of: the one its first read took. */
  now: () => Date
  /** The answer to `query` already in hand for the view on show; undefined while it is not. */
  peek: (query: UsageQuery) => Usage | undefined
  /**
   * `priority` is the request's when this call sends it; a call that follows one in flight takes it.
   * A high one waits for no other part of the page (`turn`).
   */
  read: (query: UsageQuery, signal?: AbortSignal, priority?: RequestPriority) => Promise<Usage>
  /** Forget every answer and the moment, as a refresh does: what is asked next is asked anew. */
  renew: () => void
  /** The period selection, filters and operating scope, independent of the live clock. */
  viewKey: () => string | null
}

const received = new WeakMap<Usage['total'], Date>()
export const receivedAt = (usage: Usage) => received.get(toRaw(usage.total))

/** The answer to `query` once the names of the sessions it tells apart are in hand too. */
async function readNamed(query: UsageQuery, init: ReadInit) {
  const usage = await fetchUsage(query, init)
  await sessionNamesInHand(
    usage.rows.flatMap(({ group: { executor } }) =>
      executor?.id && !executor.title ? [executor.id] : [],
    ),
  )
  return usage
}

const currentPeriod = (usage: Usage): Usage => ({ ...usage, comparison: null })

/**
 * The page's shared reads for the view `viewKey` names: a new key, like `renew`, forgets every
 * answer and the moment. `clock` is the time a new view is read as of, and `space` the space every
 * read is narrowed to, which `viewKey` names too. `turn` is the moment a read of no urgency may go.
 */
export function createSharedUsage(
  viewKey: () => string,
  clock = () => new Date(),
  space: () => string | null = () => null,
  turn?: () => Promise<void> | undefined,
): SharedUsage {
  /** Each read still waiting for its turn, by its key: set, it goes at once. */
  const waiting = new Map<string, ShallowRef<boolean>>()

  /** Holds a read until its turn, or until the section on show asks the same. */
  async function holdUntil(turned: Promise<void>, name: string) {
    const goes = shallowRef(false)
    waiting.set(name, goes)
    await Promise.race([turned, until(goes).toBe(true)])
    goes.value = true
    // The same read of a renewed view may wait under this name by now.
    if (waiting.get(name)?.value) waiting.delete(name)
  }

  const queries = createViewQueries<Usage>()
  let moment: Date | null = null
  let view: string | null = null

  function renew() {
    queries.renew()
    moment = null
  }

  /** Forgets what was asked for another view than the one on show. */
  function sync() {
    const current = viewKey()
    if (current === view) return
    view = current
    renew()
  }

  function now() {
    sync()
    moment ??= clock()
    return moment
  }

  const scoped = (query: UsageQuery): UsageQuery => ({ ...query, space: space() })

  const keyOf = (query: UsageQuery) => usageParameters(scoped(query)).toString()

  const withComparison = (query: UsageQuery) =>
    query.compare ? undefined : queries.get(keyOf({ ...query, compare: true }))

  function read(asked: UsageQuery, signal?: AbortSignal, priority?: RequestPriority) {
    sync()
    const query = scoped(asked)
    const name = keyOf(query)
    const waits = waiting.get(name)
    if (waits && priority === 'high') waits.value = true
    return queries.read(name, signal, async (request, current) => {
      // A tile can use the page's comparison. If it fails, all the waiting tiles
      // share one fallback for the current period, and only in the same view.
      const combined = withComparison(query)
      if (combined) {
        try {
          return currentPeriod(await combined.read(request))
        } catch (error) {
          if (request.aborted || !current() || viewKey() !== view) throw error
        }
      }
      const turned = priority === 'high' ? undefined : turn?.()
      if (turned) {
        await holdUntil(turned, name)
        request.throwIfAborted()
      }
      const result = await readNamed(query, { signal: request, priority })
      received.set(result.total, new Date())
      return result
    })
  }

  function peek(query: UsageQuery) {
    sync()
    const exact = queries.get(keyOf(query))
    if (exact) return exact.data
    const combined = withComparison(query)?.data
    return combined && currentPeriod(combined)
  }

  return { key: keyOf, viewKey, now, peek, read, renew }
}

const SHARED: InjectionKey<SharedUsage> = Symbol('analytics-shared-usage')

/** Every read asked on its own, as of the moment it is asked: for a part shown outside the page. */
const unshared: SharedUsage = {
  key: (query) => usageParameters(query).toString(),
  viewKey: () => null,
  now: () => new Date(),
  peek: () => {},
  read: (query, signal, priority) => readNamed(query, { signal, priority }),
  renew: () => {},
}

/** The Analytics page's shared reads, for the page itself and every part inside it. */
export function provideSharedUsage(options: {
  scope: () => UsageScope
  /** When a read of another part than the section on show may be sent (`useReadTurns`). */
  turn: () => Promise<void> | undefined
  view: () => AnalyticsView
}): SharedUsage {
  const shared = createSharedUsage(
    () => {
      const { period, from, to, filters } = options.view()
      return JSON.stringify({ period, from, to, filters, scope: options.scope() })
    },
    undefined,
    () => options.scope().space,
    options.turn,
  )
  provide(SHARED, shared)
  return shared
}

/** The shared reads of the page a part stands in; each read its own outside one. */
export const useSharedUsage = () => inject(SHARED, unshared)
