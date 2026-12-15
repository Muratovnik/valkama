/**
 * What an attempt is on the wire, and what a client will accept before one starts.
 *
 * Two payloads, and they answer different questions. `capabilities` is what a
 * launch may be asked for — per client, because the clients do not agree — and
 * `history` is what has already run. The launch form is built from the first so
 * it stops offering a client an option that client refuses, which is what a
 * hard-coded list did.
 *
 * Strict, like every other read model here: a field the server sends and this
 * file does not name is a load failure rather than a silent omission. Layer 1
 * shipped a mock that agreed with the client instead of with the server, and
 * only a live screen found it.
 */

import {
  boundedList,
  boundedText,
  parseContract,
  positiveInt,
  safeText,
  strictObject,
  z,
} from '@/shared/api/contract.ts'
import { WORK_ITEM_REFERENCE } from '@/shared/api/planningModel.ts'
import { LAUNCH_PLACES } from '@/shared/api/planningSpaceModel.ts'
import { enumField, invalid, ISO, PROJECT_ID } from '@/shared/api/platformApiGuards.ts'

const EXECUTION_API = 'valkama-execution-api' as const

/** The durable lifecycle of one attempt. `attached` is a record, not a verdict. */
const EXECUTION_STATUSES = [
  'starting',
  'running',
  'complete',
  'partial',
  'refused',
  'failed',
  'cancelled',
  'attached',
] as const

/** Derived, never stored: whether this attempt is answering, asking, or done. */
const PRESENCES = ['live', 'waiting', 'terminal'] as const
const SESSION_RELATIONS = ['launched', 'resumed', 'attached'] as const
const RESULT_TRANSPORTS = ['stdout', 'file'] as const
const TELEMETRY_CONFIGURATIONS = ['environment', 'client-config', 'none'] as const
const DRIVER_HEALTH = ['ready', 'unavailable'] as const
/** How a value was obtained. A zero nobody observed is not a zero. */
const QUALITIES = ['observed', 'unknown'] as const
/** On which runs a client takes the directories beside the one it runs in. */
const ADDED_DIRS = ['fresh_and_resume', 'fresh_only', 'none'] as const
/**
 * How the suggested launch root stands, in the words a claim's roots use:
 * `missing` when its directory is not there, `unregistered` when the item's
 * project left the registry, `unavailable` when the registry could not be read,
 * one that does not parse included. Two are the launch root's own: `unbound`
 * when the item's space binds no project, `no_item` when the read names no item
 * or one that does not exist.
 */
const LAUNCH_ROOT_STATUSES = [
  'mapped',
  'missing',
  'unregistered',
  'unavailable',
  'unbound',
  'no_item',
] as const
/** Roots beside the working one: a space's projects and an item's, at most. */
const MAX_ADDED_ROOTS = 100
export const MAX_MODEL_CHARS = 120
export const MAX_REPO_CHARS = 512

const NAME = /^[\w.@:+-]{1,120}$/u

/** A field that may legitimately be blank: an unset model, an empty verdict. */
function blank(max: number) {
  return z
    .string()
    .max(max)
    .refine((value) => !/\u{0}/u.test(value), { message: 'expected bounded string' })
}

/** A launch argument counts Unicode code points, including in the attempt's history. */
function argument(max: number) {
  return blank(2 * max).refine((value) => Array.from(value).length <= max)
}

/**
 * Free text that reaches a view and may be empty. A launch that never started
 * writes `delivery: ''`, so the non-empty guard alone would refuse the payload
 * the server actually sends; the union keeps that guard for every other value.
 */
function blankSafe(max: number) {
  return z.union([z.literal(''), safeText(max)])
}

const driverHealth = {
  health: enumField(DRIVER_HEALTH),
  unavailable_reason: blank(400),
}

const driverSchema = strictObject({
  client: boundedText(NAME, 32),
  adapter_lineage_id: boundedText(NAME, 120),
  models: boundedList(boundedText(NAME, 120), 40),
  efforts: boundedList(boundedText(NAME, 32), 20),
  exact_resume: z.boolean(),
  assigns_session_identity: z.boolean(),
  mechanical_executor: z.boolean(),
  result_transport: enumField(RESULT_TRANSPORTS),
  telemetry_configuration: enumField(TELEMETRY_CONFIGURATIONS),
  ...driverHealth,
  wsl: strictObject(driverHealth),
  added_dirs: enumField(ADDED_DIRS),
})

/** A root beside the one a launch runs in, by its project. */
const addedRootShape = {
  project_id: boundedText(PROJECT_ID, 160),
  root: argument(MAX_REPO_CHARS),
}

const capabilitiesSchema = strictObject({
  interface_version: z.literal(EXECUTION_API),
  drivers: boundedList(driverSchema, 20),
  roles: boundedList(boundedText(NAME, 32), 10),
  environments: boundedList(boundedText(NAME, 32), 10),
  expected_effects: boundedList(boundedText(NAME, 40), 10),
  // The empty string is a review mode: it means "not a review", and the server
  // spells it that way rather than omitting the option.
  review_modes: boundedList(blank(40), 10),
  review_verdicts: z.record(z.string(), boundedList(boundedText(NAME, 40), 10)),
  max_prompt_chars: positiveInt(),
  // Where a launch for the named item would run: the root its space's launch
  // place chooses, as the registry maps it. The status travels with it so a blank
  // field can say why; the project and the launch place are null with no item.
  repository: argument(MAX_REPO_CHARS),
  repository_status: enumField(LAUNCH_ROOT_STATUSES),
  repository_project: boundedText(PROJECT_ID, 160).nullable(),
  launch_place: enumField(LAUNCH_PLACES).nullable(),
  // The roots the launch gets beside that one; each driver's `added_dirs` says
  // on which runs its client takes them.
  added_roots: boundedList(strictObject(addedRootShape), MAX_ADDED_ROOTS),
})

const dispositionSchema = strictObject({
  finding: blankSafe(2000),
  status: boundedText(NAME, 40),
  rationale: blankSafe(4000),
})

/**
 * The client's own verdict. Every field is optional but `outcome`, because the
 * three ways an attempt ends write three different subsets: a client that
 * reported, a launch that never started, and a stop with nothing to report.
 */
const resultSchema = strictObject({
  outcome: blank(64),
  delivery: blankSafe(16_000),
  oracle: blankSafe(16_000),
  unresolved: blankSafe(16_000),
  structured: z.boolean(),
  expected_effect: blank(64).optional(),
  review_verdict: blank(64).optional(),
  dispositions: boundedList(dispositionSchema, 100).optional(),
})

const baseReading = {
  repository: argument(MAX_REPO_CHARS),
  head: blank(64),
  branch: argument(200),
  dirty: z.boolean().nullable(),
  quality: enumField(QUALITIES),
}

const finalReading = {
  head: blank(64),
  branch: argument(200),
  dirty: z.boolean().nullable(),
  changed_files: positiveInt(true).nullable(),
  insertions: positiveInt(true).nullable(),
  deletions: positiveInt(true).nullable(),
  commits: boundedList(blank(64), 50),
  quality: enumField(QUALITIES),
}

// `added` reads each root the launch passed beside the working directory the
// same way, so a change made only there is evidence too.
const baseArtifactSchema = strictObject({
  ...baseReading,
  worktree: argument(MAX_REPO_CHARS),
  added: boundedList(strictObject({ ...addedRootShape, ...baseReading }), MAX_ADDED_ROOTS),
})

const finalArtifactSchema = strictObject({
  ...finalReading,
  added: boundedList(strictObject({ ...addedRootShape, ...finalReading }), MAX_ADDED_ROOTS),
})

const executionSessionSchema = strictObject({
  session_id: blank(128),
  relation: enumField(SESSION_RELATIONS),
  status: boundedText(NAME, 32),
  attention: blank(64),
  client: blank(32),
})

const executionSchema = strictObject({
  execution_id: boundedText(NAME, 64),
  work_item_id: blank(36),
  project_id: blank(160),
  adapter_lineage_id: blank(120),
  client_family: blank(32),
  role: blank(32),
  environment: blank(32),
  // The runner counts Unicode code points. A single one can take two UTF-16 units.
  model: argument(MAX_MODEL_CHARS),
  effort: blank(32),
  expected_effect: blank(40),
  review_mode: blank(40),
  status: enumField(EXECUTION_STATUSES),
  presence: enumField(PRESENCES),
  outcome: blank(64),
  launch_id: blank(64),
  cwd: argument(MAX_REPO_CHARS),
  resumed_from: blank(128),
  exit_code: z.number().int().nullable(),
  result: resultSchema.nullable(),
  base_artifact: baseArtifactSchema.nullable(),
  final_artifact: finalArtifactSchema.nullable(),
  started_at: boundedText(ISO, 64),
  ended_at: boundedText(ISO, 64).nullable(),
  revision: positiveInt(true),
  // The sessions linked to one attempt are not counted by the server.
  sessions: z.array(executionSessionSchema),
})

const historySchema = strictObject({
  interface_version: z.literal(EXECUTION_API),
  work_item: boundedText(WORK_ITEM_REFERENCE, 20),
  executions: boundedList(executionSchema, 200),
})

const attachedSchema = strictObject({
  interface_version: z.literal(EXECUTION_API),
  work_item: boundedText(WORK_ITEM_REFERENCE, 20),
  session_id: blank(128),
  execution_id: boundedText(NAME, 64),
})

export type ExecutionDriver = z.infer<typeof driverSchema>
export type ExecutionCapabilities = z.infer<typeof capabilitiesSchema>
export type Execution = z.infer<typeof executionSchema>
export type ExecutionHistory = z.infer<typeof historySchema>

/** An attempt that has not ended, which a stop applies to; an item has at most one. */
export function isLiveAttempt(attempt: Execution): boolean {
  return attempt.presence !== 'terminal'
}

export function validateCapabilities(value: unknown): ExecutionCapabilities {
  return parseContract(capabilitiesSchema, value, 'execution capabilities', invalid)
}

export function validateHistory(value: unknown): ExecutionHistory {
  return parseContract(historySchema, value, 'execution history', invalid)
}

export function validateAttached(value: unknown): z.infer<typeof attachedSchema> {
  return parseContract(attachedSchema, value, 'attached session', invalid)
}
