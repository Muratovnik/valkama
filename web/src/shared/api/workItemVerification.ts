/** The checks run for a work item: the recorded runs, and what each condition of it rests on. */

import {
  blankable,
  boundedList,
  boundedText,
  positiveInt,
  strictObject,
  z,
} from '@/shared/api/contract.ts'
import { enumField, ISO, UUID } from '@/shared/api/platformApiGuards.ts'

const checkRunSchema = strictObject({
  id: positiveInt(),
  command: z.string().min(1).max(400),
  exit_code: z.number().int().nullable(),
  recorded_at: boundedText(ISO, 96),
  revision: positiveInt(true),
  head: blankable(64),
  project_id: z.string().min(1),
  state: enumField(['current', 'failed', 'stale', 'unknown'] as const),
})
const conditionResultSchema = z.union([
  checkRunSchema,
  strictObject({
    state: enumField(['skipped', 'stale'] as const),
    reason: z.string().min(1).max(400),
  }),
  strictObject({ state: enumField(['unknown', 'stale'] as const) }),
])
export const verificationSchema = strictObject({
  runs: boundedList(checkRunSchema, 12),
  conditions: z.record(boundedText(UUID, 36), conditionResultSchema),
  unmentioned_paths: z.array(z.string().min(1)),
  incomplete: z.boolean(),
})
