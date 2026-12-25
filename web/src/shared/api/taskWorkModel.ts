/**
 * Whether anybody works on a task at work and what it waits for, as the server computes it at
 * every read (`server/planning/task_work.py`). A claim says who answers for a task and one
 * session may answer for thirty, so no surface reads work going on from a claim: it asks here.
 * A read carries these fields only when asked with `work=true`.
 */
import {
  blankable,
  boundedList,
  boundedText,
  positiveInt,
  strictObject,
  z,
} from '@/shared/api/contract.ts'
import { enumField, ISO } from '@/shared/api/platformApiGuards.ts'

/**
 * What a task nobody works on waits for, the first that holds: the owner's answer, the open
 * tasks that block it, what a watch of its holder waits for, the merge of its commits, its close with the code merged, its holder,
 * who took it and did nothing yet, or nobody.
 */
const WAITS = ['question', 'blocked', 'watch', 'unmerged', 'merged', 'not_started', 'idle'] as const

/** On a task in an active state alone; the counts and times are there only where they are said. */
export const taskWorkField = () =>
  strictObject({
    working: z.boolean(),
    last_work_at: boundedText(ISO, 96).nullable().optional(),
    taken_at: boundedText(ISO, 96).nullable().optional(),
    waits: enumField(WAITS).nullable().optional(),
    /** How many of its commits the main branch lacks, where that is what it waits for. */
    commits: positiveInt().optional(),
  })

export type TaskWork = z.infer<ReturnType<typeof taskWorkField>>
export type TaskWait = (typeof WAITS)[number]

/** Whether a task at work stands with nobody on it; an answer without `work` does not say so. */
export const nobodyWorks = (item: { work?: TaskWork | null }) => item.work?.working === false

/** The commits an earlier holder left off the main branch, on an open task nobody holds. */
export const unmergedWorkField = () =>
  strictObject({
    /** Who held it before its last release; null when nobody did. */
    holder: boundedText(/^[^\u{0}]{1,128}$/u, 128).nullable(),
    commits: boundedList(
      strictObject({
        repository: boundedText(/^[^\u{0}]{1,160}$/u, 160),
        hash: boundedText(/^[0-9a-f]{7,64}$/u, 64),
        subject: blankable(1000),
        main: boundedText(/^[^\u{0}]{1,255}$/u, 255),
        branches: boundedList(boundedText(/^[^\u{0}]{1,255}$/u, 255), 5),
        branches_total: positiveInt(true),
      }),
      20,
    ),
    commits_total: positiveInt(),
  })
