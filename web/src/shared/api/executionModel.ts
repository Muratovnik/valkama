/**
 * What attaching an observed session to a work item answers with.
 *
 * Strict, like every other read model here: a field the server sends and this
 * file does not name is a load failure rather than a silent omission.
 */

import { boundedText, parseContract, strictObject, z } from '@/shared/api/contract.ts'
import { WORK_ITEM_REFERENCE } from '@/shared/api/planningModel.ts'
import { invalid } from '@/shared/api/platformApiGuards.ts'

const EXECUTION_API = 'valkama-execution-api' as const

const NAME = /^[\w.@:+-]{1,120}$/u

/** The session's identity, which the server may leave blank. */
function blank(max: number) {
  return z
    .string()
    .max(max)
    .refine((value) => !/\u{0}/u.test(value), { message: 'expected bounded string' })
}

const attachedSchema = strictObject({
  interface_version: z.literal(EXECUTION_API),
  work_item: boundedText(WORK_ITEM_REFERENCE, 20),
  session_id: blank(128),
  execution_id: boundedText(NAME, 64),
})

export function validateAttached(value: unknown): z.infer<typeof attachedSchema> {
  return parseContract(attachedSchema, value, 'attached session', invalid)
}
