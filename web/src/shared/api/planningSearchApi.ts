import { z } from 'zod'

import { WORK_ITEM_REFERENCE } from '@/shared/api/planningModel.ts'
import { readJsonResponse } from '@/shared/api/readJsonResponse.ts'
import { taskWorkField } from '@/shared/api/taskWorkModel.ts'

const resultSchema = z.object({
  work_item_id: z.uuid(),
  planning_space_id: z.uuid(),
  reference: z.string().max(20).regex(WORK_ITEM_REFERENCE),
  title: z.string().min(1).max(200),
  // The key and category name a standard state in the reader's language; the name is the space's.
  state: z.object({
    key: z.string().max(32).optional(),
    name: z.string().min(1).max(200),
    category: z.string().max(32).optional(),
  }),
  claim_ref: z.string().max(200),
  work: taskWorkField().optional(),
})

export const searchSchema = z.object({
  interface_version: z.literal('valkama-planning-api'),
  work_items: z.array(resultSchema).max(50),
})

export type PlanningSearchResult = z.infer<typeof resultSchema>

export async function searchPlanningWorkItems(
  query: string,
  space: string,
  signal: AbortSignal,
): Promise<PlanningSearchResult[]> {
  const parameters = new URLSearchParams({ q: query, space, limit: '50', work: 'true' })
  const { response, payload } = await readJsonResponse(`/api/planning/search?${parameters}`, {
    signal,
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return searchSchema.parse(payload).work_items
}

const namingSchema = resultSchema.extend({
  // Null for an accepted open goal or stage, which has no state of its own.
  state: resultSchema.shape.state.nullable(),
  source: z.string().max(512),
})
const namingAnswer = searchSchema.extend({ work_items: z.array(namingSchema).max(50) })

export type NamingWorkItem = z.infer<typeof namingSchema>

async function openItems(asked: Record<string, string>, signal: AbortSignal) {
  const parameters = new URLSearchParams({ ...asked, open: 'true', work: 'true' })
  const { response, payload } = await readJsonResponse(`/api/planning/search?${parameters}`, {
    signal,
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return namingAnswer.parse(payload).work_items
}

/** The open items of every space that name `text` as written, such as a document's path. */
export const openPlanningWorkItemsNaming = (text: string, signal: AbortSignal) =>
  openItems({ q: text, exact: 'true', limit: '50' }, signal)

/** The open items of every space that hold every word typed, or carry the number typed. */
export const searchOpenPlanningWorkItems = (query: string, signal: AbortSignal) =>
  openItems({ q: query, limit: '20' }, signal)

/**
 * What is being worked on in a space: what a search offers before anything is
 * typed, which the search itself refuses to answer. One more than the editor
 * shows, because the card being written on is left out of its own list.
 */
export async function activePlanningWorkItems(
  space: string,
  signal: AbortSignal,
): Promise<PlanningSearchResult[]> {
  const parameters = new URLSearchParams({ space, category: 'active', limit: '9', work: 'true' })
  const { response, payload } = await readJsonResponse(`/api/planning/work-items?${parameters}`, {
    signal,
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return searchSchema.parse(payload).work_items
}
