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
 * An answer already in hand can be taken at once (`peek`), so a part that finds its read answered
 * draws it in the same update as the answer it belongs to, with no wait between.
 */
import { inject, provide } from 'vue'
import type { InjectionKey } from 'vue'

import type { AnalyticsView } from '@/shared/api/analyticsAddress.ts'
import { fetchUsage, usageParameters } from '@/shared/api/analyticsApi.ts'
import type { Usage, UsageFilters, UsageQuery } from '@/shared/api/analyticsApi.ts'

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
  read: (query: UsageQuery, signal?: AbortSignal) => Promise<Usage>
  /** Forget every answer and the moment, as a refresh does: what is asked next is asked anew. */
  renew: () => void
  /** The period selection, filters and operating scope, independent of the live clock. */
  viewKey: () => string | null
}

/** A request and how many readers wait for it; `settled` once it was answered or failed. */
interface Request {
  answer: Promise<Usage>
  controller: AbortController
  settled: boolean
  waiting: number
  /** The answer, once it came. */
  usage?: Usage
  forget: () => void
}

/** The answer of `request` for one reader, who may stop waiting without stopping the others. */
function follow(request: Request, signal?: AbortSignal): Promise<Usage> {
  if (signal?.aborted) return Promise.reject(signal.reason as Error)
  request.waiting += 1
  return new Promise<Usage>((resolve, reject) => {
    let waits = true
    /** This reader is done: it waits no more, whichever came first, its answer or its abort. */
    const done = () => {
      if (!waits) return false
      waits = false
      request.waiting -= 1
      signal?.removeEventListener('abort', leave)
      return true
    }
    function leave() {
      if (!done()) return
      reject(signal?.reason as Error)
      if (request.waiting > 0 || request.settled) return
      request.controller.abort()
      request.forget()
    }
    signal?.addEventListener('abort', leave, { once: true })
    request.answer.then(
      (usage) => {
        if (done()) resolve(usage)
      },
      (error: unknown) => {
        if (done()) reject(error as Error)
      },
    )
  })
}

/** A comparison adds the previous period to an otherwise identical current report. */
const currentPeriod = (usage: Usage): Usage => ({ ...usage, comparison: null })

/**
 * The page's shared reads for the view `viewKey` names: a new key, like `renew`, forgets every
 * answer and the moment. `clock` is the time a new view is read as of, and `space` the space every
 * read is narrowed to, which `viewKey` names too.
 */
export function createSharedUsage(
  viewKey: () => string,
  clock = () => new Date(),
  space: () => string | null = () => null,
): SharedUsage {
  let requests = new Map<string, Request>()
  let moment: Date | null = null
  let view: string | null = null

  const renew = () => {
    requests = new Map()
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
    query.compare ? undefined : requests.get(keyOf({ ...query, compare: true }))

  function read(asked: UsageQuery, signal?: AbortSignal) {
    if (signal?.aborted) return Promise.reject(signal.reason as Error)
    sync()
    const query = scoped(asked)
    const key = usageParameters(query).toString()
    const held = requests.get(key)
    if (held) return follow(held, signal)

    // A tile can follow the page's comparison. If that fails, its current period may still
    // be available. All readers of the tile share that fallback within this view only.
    const kept = requests
    const combined = withComparison(query)
    const controller = new AbortController()
    const send = () => fetchUsage(query, controller.signal)
    const request: Request = {
      controller,
      settled: false,
      waiting: 0,
      forget() {
        if (kept.get(key) === request) kept.delete(key)
      },
      answer: combined
        ? follow(combined, controller.signal).then(currentPeriod, (error: unknown) => {
            if (controller.signal.aborted || kept !== requests || viewKey() !== view) throw error
            return send()
          })
        : send(),
    }
    requests.set(key, request)
    request.answer.then(
      (usage) => {
        request.settled = true
        request.usage = usage
      },
      () => {
        request.settled = true
        request.forget()
      },
    )
    return follow(request, signal)
  }

  function peek(query: UsageQuery) {
    sync()
    const exact = requests.get(keyOf(query))
    if (exact) return exact.usage
    const combined = withComparison(query)?.usage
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
  read: (query, signal) => fetchUsage(query, signal),
  renew: () => {},
}

/** The Analytics page's shared reads, for the page itself and every part inside it. */
export function provideSharedUsage(options: {
  scope: () => UsageScope
  view: () => AnalyticsView
}): SharedUsage {
  const shared = createSharedUsage(
    () => {
      const { period, from, to, filters } = options.view()
      return JSON.stringify({ period, from, to, filters, scope: options.scope() })
    },
    undefined,
    () => options.scope().space,
  )
  provide(SHARED, shared)
  return shared
}

/** The shared reads of the page a part stands in; each read its own outside one. */
export const useSharedUsage = () => inject(SHARED, unshared)
