/**
 * The Analytics section «Context composition» against `valkama usage context`: one store of
 * made-up work, read by the section's read (`usage.json`) and by the command, by source
 * (`command-source.json`) and by the listing's skills (`command-listing.json`), all written by
 * `tests/test_analytics_context_section.py`, which holds the server's two reads to each other.
 * Here the section's model of its answer (`contextComposition`) is held to the command: every
 * class, source, reason of «Not attributed», share of the listing and skill window says the
 * command's figures, kind by kind and millionth by millionth. The command's figures are read
 * here from its own lines, not through the model.
 *
 * Beside that: the read asks the period read grouped by source with the listing, carrying the
 * page's filters and space; its answer is strict; the listing's shares past the first five stand
 * as one line; how far reading the runs again has come and the turns still running are said.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  contextComposition,
  LISTING_SHOWN,
  observedSkills,
} from '@/pages/analytics/utils/contextLines.ts'
import type { ContextFigures, ContextLine } from '@/pages/analytics/utils/contextLines.ts'

import { fetchQuota, fetchUsage } from '@/shared/api/analyticsApi.ts'
import { fetchContextUsage, validateContextAnswer } from '@/shared/api/analyticsContextApi.ts'

import { usageAnswer } from './fixtures/analytics.ts'
import { requestUrl, withSecurityBootstrap } from './support/request.ts'

const fixture = (name: string): unknown =>
  JSON.parse(
    readFileSync(
      fileURLToPath(new URL(`./fixtures/context-section/${name}`, import.meta.url)),
      'utf8',
    ),
  )

interface Tokens {
  cache_write_1h: number | null
  cache_write_5m: number | null
  cached_read: number | null
  input: number | null
  output: number | null
  reasoning: number | null
}
/** A line of the command: a class, a source, a reason or a skill, with its figures. */
interface CommandLine {
  estimated_api_cost_usd: number | null
  tokens: Tokens
  appended_tokens?: number
  calls?: number | null
  class?: string
  estimated_tokens?: number
  reason?: string
  requests?: number
  share?: number | null
  skill?: string | null
  subject?: string | null
}
interface Command {
  classes: CommandLine[]
  skill_windows: CommandLine[]
  sources: CommandLine[]
  total: CommandLine
  unattributed: CommandLine[]
}

const answer = fixture('usage.json')
const bySource = fixture('command-source.json') as Command
const byListing = fixture('command-listing.json') as Command

const n = (value: number | null) => (value === null ? 0 : value)
/** What the command says of a line, in the section's figures; reasoning is a part of output. */
function said(line: CommandLine) {
  const { tokens } = line
  const read = n(tokens.cached_read)
  const write = n(tokens.cache_write_5m) + n(tokens.cache_write_1h)
  const anew = n(tokens.input)
  const output = n(tokens.output)
  return {
    tokens: read + write + anew + output,
    read,
    write,
    anew,
    output,
    micro:
      line.estimated_api_cost_usd === null ? null : Math.round(line.estimated_api_cost_usd * 1e6),
    calls: line.calls ?? line.requests ?? null,
    appended: line.appended_tokens ?? 0,
    estimated: line.estimated_tokens ?? 0,
  }
}
/** The same figures of the section's line, without what the command does not say. */
function shown(figures: ContextFigures) {
  const { tokens, read, write, anew, output, micro, calls, appended, estimated } = figures
  return { tokens, read, write, anew, output, micro, calls, appended, estimated }
}

const composition = contextComposition(validateContextAnswer(answer))
const sources = composition.lines.filter(
  (line) => line.role === 'source' || line.role === 'listing',
)
const key = (klass: string | undefined, subject: string | null | undefined) =>
  JSON.stringify([klass, subject])

function payload(): { usage: Record<string, unknown> } {
  return structuredClone(answer) as { usage: Record<string, unknown> }
}

function serve(body: unknown, status = 200) {
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockImplementation(
      withSecurityBootstrap(async () => new Response(JSON.stringify(body), { status })),
    )
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('the section’s figures', () => {
  it('say the command’s total', () => {
    expect(shown(composition.total)).toEqual(said(bySource.total))
  })

  it('say each class as the command does, in its order, «Not attributed» apart', () => {
    const classes = bySource.classes.filter((line) => line.class !== 'unattributed')
    expect(composition.classes).toHaveLength(classes.length)
    expect(composition.classes.map((line) => line.klass)).toEqual(classes.map((line) => line.class))
    for (const [at, line] of composition.classes.entries())
      expect(shown(line.figures), line.klass).toEqual(said(classes[at] as CommandLine))
    const apart = bySource.classes.filter((line) => line.class === 'unattributed')
    expect(apart).toHaveLength(1)
    expect(shown(composition.unattributed.figures)).toEqual(said(apart[0] as CommandLine))
  })

  it('say each source as the command does, under its class', () => {
    expect(sources).toHaveLength(bySource.sources.length)
    const lines = new Map(sources.map((line) => [key(line.klass, line.subject), line]))
    for (const line of bySource.sources) {
      const found = lines.get(key(line.class, line.subject))
      expect(found, key(line.class, line.subject)).toBeDefined()
      expect(shown((found as ContextLine).figures)).toEqual(said(line))
      expect((found as ContextLine).parentId).toBe(`class:${line.class}`)
    }
  })

  it('say each reason of «Not attributed» with the command’s tokens', () => {
    expect(composition.unattributed.reasons).toHaveLength(bySource.unattributed.length)
    expect(
      Object.fromEntries(composition.unattributed.reasons.map((one) => [one.reason, one.tokens])),
    ).toEqual(
      Object.fromEntries(bySource.unattributed.map((line) => [line.reason, said(line).tokens])),
    )
  })

  it('say each skill’s share of the listing as the command does, under the listing', () => {
    const shares = composition.lines.filter((line) => line.role === 'share')
    expect(shares).toHaveLength(byListing.sources.length)
    expect(shares.map((line) => [line.subject, line.share, shown(line.figures)])).toEqual(
      byListing.sources.map((line) => [line.skill, line.share, said(line)]),
    )
    const listing = sources.find((line) => line.role === 'listing')
    expect(listing?.subject).toBe('*')
    for (const line of shares) expect(line.parentId).toBe(listing?.id)
  })

  it('say each skill’s window on its skill’s line, outside every sum', () => {
    expect(bySource.skill_windows).toHaveLength(1)
    const [window] = bySource.skill_windows as [CommandLine]
    const skill = sources.find((line) => line.klass === 'skill' && line.subject === window.skill)
    expect(skill?.window && shown(skill.window)).toEqual({
      ...said(window),
      appended: 0,
      estimated: 0,
    })
    // Every other line stands without one: a share, the listing, a source of another class.
    expect(composition.lines.filter((line) => line.window !== null)).toEqual([skill])
    expect(composition.total.tokens).toBe(said(bySource.total).tokens)
  })

  it('say how far reading again has come, and which lines a running turn wrote', () => {
    expect(composition.reread).toBeCloseTo(2 / 3)
    expect(composition.running).toBe(true)
    const running = sources.filter((line) => line.figures.running).map((line) => line.id)
    expect(running.toSorted()).toEqual([
      'class:output|source:response',
      'class:tool|source:Bash',
      'class:user|source:text',
    ])
    // A class a running turn wrote to is running too; one it did not is not.
    const runningClasses = composition.classes.filter((line) => line.figures.running)
    expect(runningClasses.map((line) => line.klass).toSorted()).toEqual(['output', 'tool', 'user'])
    expect(composition.classes.some((line) => line.klass === 'base')).toBe(true)
  })

  it('stand nothing for reading again once no run waits', () => {
    const done = payload()
    done.usage.reading = { runs_current: 3, runs_waiting: 0 }
    expect(contextComposition(validateContextAnswer(done)).reread).toBeNull()
  })
})

describe('the listing’s shares past the first five', () => {
  it('stand as one line closing them, the sum of the shares it stands for', () => {
    const many = payload()
    const [first] = many.usage.listing as Record<string, unknown>[]
    many.usage.listing = Array.from({ length: LISTING_SHOWN + 2 }, (_, at) => ({
      ...first,
      skill: `skill-${at}`,
      share: 0.1,
    }))
    const lines = contextComposition(validateContextAnswer(many)).lines
    const shares = lines.filter((line) => line.role === 'share')
    const rest = lines.filter((line) => line.role === 'rest')
    expect(shares).toHaveLength(LISTING_SHOWN)
    expect(rest).toHaveLength(1)
    expect(rest[0]?.count).toBe(2)
    expect(rest[0]?.figures.tokens).toBe(2 * (shares[0]?.figures.tokens ?? Number.NaN))
    expect(rest[0]?.share).toBeCloseTo(2 / (LISTING_SHOWN + 2))
  })
})

describe('skill listing, loads and activity', () => {
  it('keeps the three token totals and the listing share separate', () => {
    const skill = observedSkills(validateContextAnswer(answer)).get('release-notes')
    expect(skill).toMatchObject({
      listing: { tokens: 230, share: 0.5 },
      load: { tokens: 240, count: 1 },
      window: { tokens: 1590, count: 3 },
    })
  })

  it('counts unnamed listing tokens and preserves zero and unknown shares', () => {
    const usage = validateContextAnswer(answer)
    const [sample] = usage.listing
    if (!sample) throw new Error('The made-up context needs a listing share')
    usage.listing = [
      { skill: 'dominant', count: 99_998, share: 1 },
      { skill: 'tiny', count: 1, share: 0 },
      { skill: null, count: 1, share: 0 },
      { skill: 'zero', count: 0, share: 0 },
      { skill: 'unknown-share', count: 0, share: null },
    ].map(({ skill, count, share }) => ({
      ...sample,
      skill,
      share,
      tokens: { ...sample.tokens, input: count, cache_write_5m: 0, cached_read: 0 },
    }))
    const watched = observedSkills(usage)
    const tree = contextComposition(usage).lines
    for (const [skill, share] of [
      ['dominant', 0.99998],
      ['tiny', 0.00001],
      ['zero', 0],
      ['unknown-share', null],
    ] as const) {
      expect(watched.get(skill)?.listing?.share).toBe(share)
      expect(tree.find((line) => line.role === 'share' && line.subject === skill)?.share).toBe(
        share,
      )
    }
  })
})

describe('the section’s read', () => {
  const history = { from: '2030-03-01', to: '2030-07-01', utcOffset: 0, filters: {} }

  it('lets the selected report finish before the last daily tile in a serial queue', async () => {
    vi.useFakeTimers()
    const tile = usageAnswer({
      first: new Date('2030-03-01T00:00:00Z'),
      days: 122,
      groupBy: ['model'],
      stretches: [],
    })
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const source = requestUrl(input).includes('group_by=context_source')
      await new Promise((resolve) => setTimeout(resolve, source ? 16_000 : 24_000))
      return Response.json(source ? answer : tile)
    })
    vi.stubGlobal('fetch', fetchMock)
    const context = fetchContextUsage(history)
    const model = fetchUsage({ ...history, compare: false, groupBy: ['model'] })
    const done = Promise.allSettled([context, model])
    await vi.advanceTimersByTimeAsync(16_000)
    await expect(context).resolves.toMatchObject({ rows: expect.any(Array) })
    await vi.advanceTimersByTimeAsync(8000)
    const results = await done
    expect(results.map((read) => read.status)).toEqual(['fulfilled', 'fulfilled'])
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('bounds a stalled daily reading without extending the quota or hourly deadlines', async () => {
    vi.useFakeTimers()
    const waiting = vi.fn<typeof fetch>(() => new Promise<Response>(() => {}))
    vi.stubGlobal('fetch', waiting)
    const historyRead = fetchContextUsage(history)
    const shortRead = fetchUsage({
      ...history,
      to: '2030-03-02',
      step: 'hour',
      compare: false,
      groupBy: ['seat'],
    })
    const done = Promise.allSettled([historyRead, shortRead, fetchQuota(0)])
    const aborted = () => waiting.mock.calls.map(([, init]) => init?.signal?.aborted)
    await vi.advanceTimersByTimeAsync(15_000)
    expect(aborted()).toEqual([false, true, true])
    await vi.advanceTimersByTimeAsync(45_000)
    expect(aborted()).toEqual([true, true, true])
    for (const result of await done) {
      expect(result).toMatchObject({ status: 'rejected', reason: { code: 'request_timeout' } })
    }
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each([
    [0, 15_000],
    [58_000, 60_000],
  ])('bounds the daily body and the entire read with headers at %i ms', async (wait, limit) => {
    vi.useFakeTimers()
    const response = new Response('{}')
    vi.spyOn(response, 'json').mockReturnValue(new Promise(() => {}))
    const client = vi.fn<typeof fetch>(async () => {
      await new Promise((resolve) => setTimeout(resolve, wait))
      return response
    })
    vi.stubGlobal('fetch', client)
    const refusal = expect(fetchContextUsage(history)).rejects.toMatchObject({
      code: 'request_timeout',
    })
    await vi.advanceTimersByTimeAsync(limit - 1)
    expect(client.mock.calls[0]?.[1]?.signal?.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await refusal
    expect(client.mock.calls[0]?.[1]?.signal?.aborted).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('lets the server drop both kinds of abandoned usage read without changing quota reads', async () => {
    const calls = serve({}, 500)
    const range = { from: '2030-03-04', to: '2030-03-05', utcOffset: 0, filters: {} }
    const marker = () =>
      new Headers(calls.mock.calls.at(-1)?.[1]?.headers).get('X-Valkama-Cancel-On-Close')
    await expect(fetchContextUsage(range)).rejects.toThrow(/HTTP 500/u)
    expect(marker()).toBe('1')
    await expect(fetchUsage({ ...range, compare: false, groupBy: ['model'] })).rejects.toThrow(
      /HTTP 500/u,
    )
    expect(marker()).toBe('1')
    await expect(fetchQuota(0)).rejects.toThrow(/HTTP 500/u)
    expect(marker()).toBeNull()
  })

  it('asks the period by source with the listing, the page’s filters and its space', async () => {
    const fetchMock = serve(answer)
    await fetchContextUsage({
      from: '2030-03-04',
      to: '2030-03-05',
      utcOffset: 180,
      filters: { project: ['alpha'], model: [null] },
      space: 'MAIN',
      step: 'day',
    })
    const url = new URL(requestUrl(fetchMock.mock.calls.at(-1)?.[0] ?? ''), 'https://example.test')
    expect(url.pathname).toBe('/api/analytics/usage')
    expect(Object.fromEntries(url.searchParams)).toEqual({
      from: '2030-03-04',
      to: '2030-03-05',
      step: 'day',
      utc_offset: '180',
      group_by: 'context_source',
      listing: 'true',
      project: 'alpha',
      none: 'model',
      space: 'MAIN',
    })
  })

  it('refuses a field nobody declared, another grouping, and a refusal of the read', async () => {
    const extra = payload()
    extra.usage.surprise = 1
    expect(() => validateContextAnswer(extra)).toThrow(/surprise/u)
    const grouped = payload()
    grouped.usage.group_by = ['model']
    expect(() => validateContextAnswer(grouped)).toThrow(/group_by/u)
    const unlisted = payload()
    delete unlisted.usage.listing
    expect(() => validateContextAnswer(unlisted)).toThrow(/listing/u)
    serve({}, 500)
    await expect(
      fetchContextUsage({ from: '2030-03-04', to: '2030-03-05', utcOffset: 0, filters: {} }),
    ).rejects.toThrow(/HTTP 500/u)
  })
})
