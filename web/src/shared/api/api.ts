/**
 * The routes that belong to no module's own client: what a session and an attached commit point
 * at. Planning owns `planningApi.ts`, executions own `executionApi.ts` and the Kernel owns
 * `platformApi.ts`. Each answer is read through its schema, as theirs are.
 */

import { fromValidator, strictObject, z } from '@/shared/api/contract.ts'
import { validateEntityRef } from '@/shared/api/platformEntityRef.ts'
import { secureFetch } from '@/shared/api/secureFetch.ts'
import type { PlanningSpaceEntityRef, ResolvedRef } from '@/shared/types/reference.ts'

const spaceEntity = fromValidator((value, path) => {
  const entity = validateEntityRef(value, path)
  if (entity.kind !== 'planning-space') throw new Error(`${path}: expected a planning space`)
  return entity as PlanningSpaceEntityRef
})

const spaceRoot = strictObject({
  status: z.enum(['mapped', 'missing', 'ambiguous', 'malformed', 'unavailable']),
  resource_ref: spaceEntity.nullable(),
  canonical_root: z.string().nullable(),
  reason: z.string(),
  effective_cwd: z.string(),
  session_cwd: z.string(),
  fallback: z.boolean(),
  source: z.string().optional(),
  validated: z.boolean().optional(),
})

const resolvedRef = strictObject({
  kind: z.enum(['session', 'commit']),
  value: z.string(),
  resolved: z.boolean(),
  detail: z.string(),
  at: z.string().optional(),
  client: z.string().optional(),
  client_family: z.enum(['claude', 'codex', 'other']).optional(),
  cwd: z.string().optional(),
  repository: z.string().optional(),
  session: z.string().optional(),
  session_cwd: z.string().optional(),
  session_folder: z.string().optional(),
  space_root: spaceRoot.optional(),
  status: z.string().optional(),
  work_item: z.string().nullable().optional(),
})

const commitFiles = strictObject({
  base: z.string(),
  files: z.array(z.string()),
  truncated: z.boolean(),
  file_ids: z.array(z.string()).optional(),
})
/** An exact attachment compared with its first parent, or the empty tree at the root. */
export type CommitFiles = z.infer<typeof commitFiles>

const commitPatch = strictObject({ binary: z.boolean(), patch: z.string(), truncated: z.boolean() })
export type CommitPatch = z.infer<typeof commitPatch>

export const validateResolvedRef = (payload: unknown): ResolvedRef => resolvedRef.parse(payload)

export const validateCommitFiles = (payload: unknown): CommitFiles => commitFiles.parse(payload)
export const validateCommitPatch = (payload: unknown): CommitPatch => commitPatch.parse(payload)

const refusal = z.object({ error: z.string() })

/** The words of a refusal: `error` of a JSON answer, or a plain one as it is. */
function refusalText(body: string): string {
  try {
    return refusal.parse(JSON.parse(body)).error
  } catch {
    return body
  }
}

async function json(input: string, init?: RequestInit): Promise<unknown> {
  const response = await secureFetch(input, init)
  if (!response.ok) throw new Error(`${response.status} ${refusalText(await response.text())}`)
  return response.json()
}

/**
 * What git says of an attached commit: its subject and the files it changed, asked in the
 * registered root of its repository alone. A root this machine lacks is an answer that did
 * not resolve, with the reason in its detail.
 */
export async function fetchCommit(repository: string, hash: string): Promise<ResolvedRef> {
  const query = new URLSearchParams({ repository, hash })
  return validateResolvedRef(await json(`/api/commit?${query.toString()}`))
}

export async function fetchCommitFiles(
  repository: string,
  hash: string,
  signal: AbortSignal,
  item: string,
) {
  const query = new URLSearchParams({ repository, hash, item, view: 'changes' })
  return validateCommitFiles(await json(`/api/commit?${query.toString()}`, { signal }))
}

export async function fetchCommitPatch(
  {
    repository,
    hash,
    file,
    item,
  }: { file: string; hash: string; item: string; repository: string },
  signal: AbortSignal,
) {
  const query = new URLSearchParams({ repository, hash, file, item, view: 'changes' })
  return validateCommitPatch(await json(`/api/commit?${query.toString()}`, { signal }))
}

export async function fetchSessionContext(id: string): Promise<ResolvedRef> {
  return validateResolvedRef(await json(`/api/session?id=${encodeURIComponent(id)}`))
}
