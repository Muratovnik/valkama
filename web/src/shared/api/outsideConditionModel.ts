/**
 * The conditions of the world outside, which Valkama reads over the network: what each waits
 * for, how it ended, what the last read found, why one could not be read, and how the checks of
 * a waiting one go (`checked`). `server/planning/composed.py` defines each key with its values.
 *
 * Titles, versions, tags, names of checks and values of a page are other people's text: the
 * interface shows them as plain words, never as markup.
 */
import { message, outcomeActSchema } from '@/shared/api/composedMessage.ts'
import { boundedList, boundedText, positiveInt, strictObject, z } from '@/shared/api/contract.ts'
import { ISO } from '@/shared/api/platformApiGuards.ts'

/** A line of somebody else's text, cut by the server; a page may give an empty one. */
const foreign = z.string().max(500)
const named = foreign.min(1)
const url = z.string().min(1).max(2048)
const commit = z.string().regex(/^[0-9a-f]{40}$/u)
const registry = z.enum(['npm', 'pypi'])
const awaits = z.enum(['merged', 'closed', 'answered'])
const how = z.enum(['merged', 'closed'])
/** What a page is asked: that it is there, or how its text or its field stands to a value. */
const test = z.enum(['exists', 'contains', 'equals', 'at_least', 'changed'])
const field = foreign.nullable()
const value = foreign.nullable()
const at = boundedText(ISO, 96)
/** What the watch's action did, or null for one that only wakes and for put-off work. */
const did = outcomeActSchema.nullable()

export const OUTSIDE_CONDITIONS = [
  message('github_commit', { repository: named, commit }),
  message('github_release', { repository: named, tag: named }),
  message('github_thread', { target: named, what: z.enum(['pr', 'issue']), awaits }),
  message('package', { registry, name: named, version: named, newer: z.boolean() }),
  message('page', { url, test, field, value }),
] as const

/** What a read found the last time the condition could be read. */
const seenSchema = z.discriminatedUnion('key', [
  message('checks', { done: positiveInt(true), total: positiveInt(true) }),
  message('open', {}),
  message('none', {}),
  message('version', { version: named }),
  message('missing', { status: positiveInt() }),
  message('page', { title: foreign }),
  message('value', { value: foreign }),
  message('script', { said: foreign }),
])

/** Why a condition could not be read. */
export const checkErrorSchema = z.discriminatedUnion('key', [
  message('status', { status: positiveInt() }),
  message('timeout', {}),
  message('network', {}),
  message('redirects', {}),
  message('large', {}),
  message('address', {}),
  message('private', { host: named }),
  message('limited', {}),
  message('shape', {}),
  message('not_json', {}),
  message('no_field', { field: named }),
  message('no_version', { value: foreign }),
  message('robot', {}),
  message('broken', {}),
  message('script_exit', { code: z.number().int(), said: foreign }),
  message('script_timeout', { seconds: positiveInt() }),
  message('script_start', { reason: named }),
])

/** How a wait on the world outside ended. */
export const OUTSIDE_OUTCOMES = [
  message('checks', {
    repository: named,
    commit,
    result: z.enum(['passed', 'failed']),
    failed: boundedList(foreign, 20),
    failures: positiveInt(true),
    total: positiveInt(),
    url,
    did,
  }),
  message('github_ended', { target: named, how, url, did }),
  message('github_answered', { target: named, by: named, url, did }),
  message('github_missed', { target: named, how, awaits, url, did: did.optional() }),
  message('released', { repository: named, tag: named, url, did }),
  message('published', { registry, name: named, version: named, url, did }),
  message('page', { url, test, field, value, did }),
  message('unreadable', {
    error: checkErrorSchema,
    since: at,
    gone: z.boolean(),
    did: did.optional(),
  }),
] as const

/**
 * How the checks of a waiting condition go: when it was last read and is read next, what stood
 * there, and the error of the reads since, with the moment of the first; each text in English as
 * an agent reads it and by its key and values.
 */
export const checkedSchema = strictObject({
  at: at.nullable(),
  next_at: at,
  seen: z.string().max(1000).nullable(),
  seen_message: seenSchema.nullable(),
  error: z.string().max(1000).nullable(),
  error_message: checkErrorSchema.nullable(),
  error_since: at.nullable(),
  /** The owner switched the scripts of agents off, so this one is not run. */
  off: z.literal(true).optional(),
  /** When the script last ran, where a run of it is overdue: nobody looks meanwhile. */
  unrun_since: at.optional(),
})

/** The keys of the reads, which the tests hold to the service's list. */
export const CHECK_UNIONS = { seen: seenSchema, errors: checkErrorSchema }

type Of<T extends readonly z.ZodType[]> = z.infer<T[number]>
export type OutsideCondition = Of<typeof OUTSIDE_CONDITIONS>
export type OutsideOutcome = Of<typeof OUTSIDE_OUTCOMES>
export type Seen = z.infer<typeof seenSchema>
export type CheckError = z.infer<typeof checkErrorSchema>
export type Checked = z.infer<typeof checkedSchema>
