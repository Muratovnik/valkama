/**
 * What the period's requests held in their context, `GET /api/analytics/usage` grouped by
 * `context_source` with `listing=true`: the read the Analytics section «Context composition»
 * draws. It carries the page's filters, scope and period as the page's other reads do
 * (`usageParameters`), so the section answers for the work the page shows.
 *
 * The answer is the period read's (`docs/connection-contract.md`, "What agent work spent in a
 * period"), its rows a source each: `context_source` names the class and the subject, and each row
 * adds the context's own measures — calls, the tokens it appended, how many of its tokens were
 * estimated, its attribution and whether a turn still running wrote it (`running`). Beside them
 * the answer says each skill's share of the skill listing apart from every row (`listing`), what
 * the requests cost while each skill ran (`skill_windows`), outside every sum, and how far
 * reading the runs again has come over the whole store (`reading`). Strict like every contract
 * here: a field nobody declared is refused rather than drawn.
 */

import {
  usageMeasures,
  usageMoment,
  usageParameters,
  usagePeriodSchema,
  usageTotalSchema,
} from '@/shared/api/analyticsApi.ts'
import type { UsageQuery } from '@/shared/api/analyticsApi.ts'
import { boundedText, parseContract, positiveInt, strictObject, z } from '@/shared/api/contract.ts'
import { tokensSchema } from '@/shared/api/planningUsageApi.ts'
import { enumField, invalid } from '@/shared/api/platformApiGuards.ts'
import { readJsonResponse } from '@/shared/api/readJsonResponse.ts'

const VALUE = /^[^\u{0}]{1,512}$/u
/** A class of the vocabulary: a short lowercase word (`server/telemetry/usage_sources.py`). */
const CLASS = /^[a-z_]{1,32}$/u

/** How a group's tokens were attributed; null for a group with none. */
const ATTRIBUTIONS = ['measured', 'estimated', 'mixed'] as const

/** A context group's measures: the spend of its parts and the context's own figures. */
const contextMeasures = {
  agent_seconds: z.null(),
  estimated_seconds: z.null(),
  quality: z.null(),
  tokens: tokensSchema,
  estimated_api_cost_usd: z.number().nonnegative().nullable(),
  unpriced_tokens: positiveInt(true),
  /** The records that brought it: the calls of a tool, the loads of a skill. */
  calls: positiveInt(true).nullable(),
  appended_tokens: positiveInt(true),
  estimated_tokens: positiveInt(true),
  attribution: enumField(ATTRIBUTIONS).nullable(),
  /** Whether a turn still running wrote any of it, so a later write can move its figures. */
  running: z.boolean(),
}

/** A source: its class, and its subject as the client wrote it, null where it has none. */
const sourceSchema = strictObject({
  id: boundedText(VALUE, 512).nullable(),
  unknown: z.boolean(),
  class: boundedText(CLASS, 32),
  subject: boundedText(VALUE, 512).nullable(),
})

const rowSchema = strictObject({
  group: strictObject({ context_source: sourceSchema }),
  ...contextMeasures,
})

/** A skill's share of the listing; `skill` null for a listing version no share was kept for. */
const listingSchema = strictObject({
  skill: boundedText(VALUE, 512).nullable(),
  share: z.number().min(0).max(1).nullable(),
  ...contextMeasures,
})

/** What the requests made while a skill ran spent: no part of any row or sum. */
const windowSchema = strictObject({
  skill: boundedText(VALUE, 512).nullable(),
  requests: positiveInt(true),
  tokens: tokensSchema,
  estimated_api_cost_usd: z.number().nonnegative().nullable(),
  unpriced_tokens: positiveInt(true),
})

const contextUsageSchema = strictObject({
  period: usagePeriodSchema,
  group_by: z.tuple([z.literal('context_source')]),
  cost_basis: z.string().min(1).max(512),
  last_event_at: usageMoment().nullable(),
  total: usageTotalSchema,
  rows: z.array(rowSchema),
  series: z.array(
    strictObject({
      start: usageMoment(),
      end: usageMoment(),
      ...usageMeasures,
      groups: z.array(rowSchema),
    }),
  ),
  unplaced: strictObject({ total: usageTotalSchema, rows: z.array(rowSchema) }).nullable(),
  comparison: z.null(),
  skill_windows: z.array(windowSchema),
  /** Over the whole store: the runs the current reading wrote, and those still waiting. */
  reading: strictObject({ runs_current: positiveInt(true), runs_waiting: positiveInt(true) }),
  listing: z.array(listingSchema),
})

const answerSchema = strictObject({
  interface_version: z.literal('valkama-analytics-api', {
    message: 'expected valkama-analytics-api',
  }),
  usage: contextUsageSchema,
})

export type ContextUsage = z.infer<typeof contextUsageSchema>
export type ContextRow = ContextUsage['rows'][number]
export type ContextListing = ContextUsage['listing'][number]
export type ContextWindow = ContextUsage['skill_windows'][number]

/** The answer, or a refusal naming what does not fit the contract. */
export function validateContextAnswer(payload: unknown): ContextUsage {
  return parseContract(answerSchema, payload, 'analytics.context', invalid).usage
}

/** The read the section asks: the page's query, grouped by source, with the listing's shares. */
export type ContextQuery = Omit<UsageQuery, 'compare' | 'groupBy'>

export async function fetchContextUsage(
  query: ContextQuery,
  signal?: AbortSignal,
): Promise<ContextUsage> {
  const path = '/api/analytics/usage'
  const parameters = usageParameters({ ...query, compare: false, groupBy: [] })
  parameters.set('group_by', 'context_source')
  parameters.set('listing', 'true')
  const { response, payload } = await readJsonResponse(`${path}?${parameters}`, { signal })
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`)
  return validateContextAnswer(payload)
}
