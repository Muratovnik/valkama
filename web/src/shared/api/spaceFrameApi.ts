/**
 * A space without its work: its record, its workflow and the labels its items carry. What needs
 * no more of a space reads this: the space's whole read holds every item it ever had, megabytes
 * in an old one, and a card opened beside no board waited seconds for it to offer its next state.
 */
import { parseContract, positiveInt, strictObject, z } from '@/shared/api/contract.ts'
import { query, request } from '@/shared/api/planningApi.ts'
import {
  openContainerSchema,
  PLANNING_READ_MODEL,
  workflowSchema,
} from '@/shared/api/planningModel.ts'
import { spaceIdentitySchema } from '@/shared/api/planningSpaceModel.ts'
import { workLabel } from '@/shared/api/planningText.ts'
import { invalid } from '@/shared/api/platformApiGuards.ts'
import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'

const spaceFrameSchema = strictObject({
  interface_version: z.literal(PLANNING_READ_MODEL),
  planning_space: spaceIdentitySchema,
  workflow: workflowSchema,
  /** How many of the space's own items carry each label. */
  labels: z.record(workLabel, positiveInt()),
})
export type SpaceFrame = z.infer<typeof spaceFrameSchema>

export const validateSpaceFrame = (value: unknown): SpaceFrame =>
  parseContract(spaceFrameSchema, value, 'space', invalid)

export async function fetchSpaceFrame({ data_scope_id, space_key }: PlanningSpaceRef) {
  const answer = await request(`/api/planning/space${query({ data_scope_id, space_key })}`)
  return validateSpaceFrame(answer)
}

const openContainersSchema = strictObject({
  interface_version: z.literal(PLANNING_READ_MODEL),
  containers: z.array(openContainerSchema),
})

export const validateOpenContainers = (value: unknown) =>
  parseContract(openContainersSchema, value, 'containers', invalid).containers

/** The open goals and stages of a space, under one of which an item may be put. */
export async function fetchOpenContainers({ data_scope_id, space_key }: PlanningSpaceRef) {
  const path = `/api/planning/space/containers${query({ data_scope_id, space_key })}`
  return validateOpenContainers(await request(path))
}
