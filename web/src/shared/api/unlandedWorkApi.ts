/**
 * The closed work whose code is not on its repository's main branch:
 * `GET /api/planning/commits/unlanded`, read by a space, by a project in it, or with neither for
 * the whole store, the last closed first. `recent` counts those closed in the last thirty days,
 * which lead `items`. Each item carries only the commits that did not arrive, and `unchecked`
 * counts by reason the items nothing could be said of.
 */
import { boundedText, parseContract, positiveInt, strictObject, z } from '@/shared/api/contract.ts'
import { request } from '@/shared/api/planningApi.ts'
import { WORK_ITEM_REFERENCE } from '@/shared/api/planningModel.ts'
import { enumField, invalid, ISO, PROJECT_ID } from '@/shared/api/platformApiGuards.ts'

/** The most items the list answers in one read. */
const MOST = 500

/**
 * How long the page waits for the read. The first one after the server starts goes through the
 * whole history of each repository, which took half a minute on a large one.
 */
const WAIT_MS = 120_000

/** Why a commit could not be compared, in the order the server gives them. */
const UNCHECKED_REASONS = [
  'gone',
  'no_repository',
  'no_main_branch',
  'unreadable',
  'no_change',
] as const

const branch = boundedText(/^[^\u{0}]{1,500}$/u, 500)

const commitSchema = strictObject({
  repository: boundedText(PROJECT_ID, 160),
  display_name: boundedText(/^[^\u{0}]{1,200}$/u, 200).nullable(),
  hash: boundedText(/^[0-9a-f]{7,64}$/u, 64),
  subject: z.string().max(10_000),
  main: branch,
  branches: z.array(branch),
  branches_total: positiveInt(true),
}).refine(
  (commit) => commit.branches.length <= commit.branches_total,
  'The number of branches disagrees with the list',
)

const itemSchema = strictObject({
  reference: boundedText(WORK_ITEM_REFERENCE, 20),
  title: z.string().max(10_000),
  closed_at: boundedText(ISO, 96),
  commits: z.array(commitSchema).min(1),
})

const listSchema = strictObject({
  total: positiveInt(true),
  recent: positiveInt(true),
  unchecked: z.array(
    strictObject({ reason: enumField(UNCHECKED_REASONS), items: positiveInt(false) }),
  ),
  items: z.array(itemSchema).max(MOST),
}).refine(
  ({ total, recent, items }) =>
    recent <= total &&
    (total === 0 ? items.length === 0 : items.length > 0 && items.length <= total),
  'The number of items disagrees with the list',
)

export type UnlandedWork = z.infer<typeof listSchema>

/** The closed work without its code on the main branch, in a scope of the page. */
export async function readUnlandedWork(
  scope: { project: string | null; space: string | null },
  signal?: AbortSignal,
): Promise<UnlandedWork> {
  const search = new URLSearchParams({ limit: String(MOST) })
  if (scope.space !== null) search.set('space', scope.space)
  if (scope.project !== null) search.set('project', scope.project)
  const payload = await request(`/api/planning/commits/unlanded?${search}`, { signal }, WAIT_MS)
  return parseContract(listSchema, payload, 'planning.commits.unlanded', invalid)
}
