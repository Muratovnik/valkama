import { writeFailure } from '@/entities/work-item/utils/writeFailure.ts'

import { planningRefusal } from '@/shared/api/planningApi.ts'

/** Why a tile went back to its column, in the reader's language; the board is read again by then. */
export const moveFailure = (error: unknown, t: (key: string) => string) =>
  planningRefusal(error)?.code === 'revision_conflict'
    ? t('workItem.moveConflict')
    : writeFailure(error, t)
