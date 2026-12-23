import { computed, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useSettingFailureText } from '@/pages/settings/composables/useParticipation.ts'
import { useStoredRecord, windowRecords } from '@/pages/settings/composables/useStoredRecord.ts'

import { participationRefusal, writeLaunchPlace } from '@/shared/api/participationApi.ts'
import type { LaunchPlace } from '@/shared/api/participationApi.ts'
import { fetchPlanning } from '@/shared/api/planningApi.ts'
import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import { byUse } from '@/shared/lib/byUse.ts'

function placeRecord(ref: PlanningSpaceRef, failureText: ReturnType<typeof useSettingFailureText>) {
  // A slow answer for another space must never replace the current suggestions.
  const labels = shallowRef<readonly string[] | null>(null)
  let latest = 0
  const record = useStoredRecord<LaunchPlace, 'launch'>({
    read: async () => {
      const request = ++latest
      const model = await fetchPlanning(ref)
      if (model.planning_space?.key !== ref.space_key) throw new Error('the space is not there')
      if (request === latest) labels.value = model.work_items.flatMap((item) => item.labels)
      return model.planning_space.launch_place
    },
    write: (place) => writeLaunchPlace(ref, place),
    refused: (error) => participationRefusal(error) !== null,
    isApplied: (record, place) => record === place,
    failureText,
  })
  return { ...record, labels }
}

const useRecords = windowRecords<ReturnType<typeof placeRecord>>()

/**
 * What the participation tab reads from the space itself: where its launches run, and the
 * labels its work carries, which a label's rule is added from.
 *
 * The launch place is a field of the space's record with its own write, not a value of the
 * participation setting, so it has its own queue, its own way back on a refusal and its own
 * refresh from the answer, and a refused participation write never touches it. Both come
 * from one read of the space, the one the board takes.
 */
export function useSpacePlace(space: () => PlanningSpaceRef | null) {
  const failureText = useSettingFailureText()
  const { locale } = useI18n()
  const records = useRecords()

  const stored = computed(() => {
    const ref = space()
    if (ref === null) return null
    const name = `${ref.data_scope_id}/${ref.space_key}`
    let found = records.get(name)
    if (found === undefined) {
      found = placeRecord(ref, failureText)
      records.set(name, found)
    }
    return found
  })

  watch(
    () => stored.value,
    (next) => {
      void next?.load()
    },
    { immediate: true },
  )

  return {
    /** Null until it has been read, and with no space chosen. */
    place: computed(() => stored.value?.record.value ?? null),
    loadFailed: computed(() => stored.value?.loadFailed.value ?? false),
    labels: computed(() => byUse(stored.value?.labels.value ?? [], locale.value)),
    /** Whether the space's labels have been read; with no space chosen there are none to read. */
    labelsRead: computed((): 'failed' | 'reading' | 'read' => {
      const place = stored.value
      if (place === null || place.labels.value !== null) return 'read'
      return place.loadFailed.value ? 'failed' : 'reading'
    }),
    load: () => stored.value?.load(),
    choose: (place: LaunchPlace) => stored.value?.put('launch', place),
    failure: computed(() => stored.value?.failureOf('launch') ?? ''),
  }
}
