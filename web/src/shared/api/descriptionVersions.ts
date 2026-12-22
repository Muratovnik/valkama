/** Fetch previous text separately so a normal card never downloads twenty copies. */
import { positiveInt, strictObject, z } from '@/shared/api/contract.ts'
import { request } from '@/shared/api/planningApi.ts'

/** A new item stands at revision 0, so its first text is replaced at that revision. */
const entry = strictObject({
  revision: positiveInt(true),
  description: z.string().max(40_000),
  replaced_by: z.string().min(1).max(256),
  replaced_at: z.iso.datetime(),
})
const response = strictObject({
  interface_version: z.literal('valkama-planning-api'),
  work_item: strictObject({
    reference: z.string().min(1),
    revision: positiveInt(true),
    description_versions: z.array(entry).max(20),
  }),
})

export type DescriptionHistory = z.infer<typeof response>['work_item']

export async function fetchDescriptionVersions(id: string, signal: AbortSignal) {
  const query = new URLSearchParams({ id, parts: 'description_versions' })
  const answer = await request(`/api/planning/work-item?${query.toString()}`, { signal })
  return response.parse(answer).work_item
}
