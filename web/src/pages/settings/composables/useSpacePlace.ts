import { computed, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useSettingFailureText } from '@/pages/settings/composables/useParticipation.ts'
import { useStoredRecord, windowRecords } from '@/pages/settings/composables/useStoredRecord.ts'

import { participationRefusal, writeLaunchPlace } from '@/shared/api/participationApi.ts'
import type { LaunchPlace } from '@/shared/api/participationApi.ts'
import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import { fetchSpaceFrame } from '@/shared/api/spaceFrameApi.ts'
import { byCount } from '@/shared/lib/byUse.ts'

function placeRecord(ref: PlanningSpaceRef, failureText: ReturnType<typeof useSettingFailureText>) {
  // A slow answer for another space must never replace the current suggestions.
  const labels = shallowRef<Readonly<Record<string, number>> | null>(null)
  let latest = 0
  const record = useStoredRecord<LaunchPlace, 'launch'>({
    read: async () => {
      const request = ++latest
      const space = await fetchSpaceFrame(ref)
      if (space.planning_space.key !== ref.space_key) throw new Error('the space is not there')
      if (request === latest) labels.value = space.labels
      return space.planning_space.launch_place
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
 * labels its work carries, which a label's rule is added from. A rule of all spaces is added
 * from the labels of every one of them (`everySpace`): read from none, the field said there was
 * no such label and offered to create one that hundreds of tasks carry.
 *
 * The launch place is a field of the space's record with its own write, not a value of the
 * participation setting, so it has its own queue, its own way back on a refusal and its own
 * refresh from the answer, and a refused participation write never touches it. Both come
 * from one read of the space without its items.
 */
export function useSpacePlace(
  space: () => PlanningSpaceRef | null,
  everySpace: () => readonly PlanningSpaceRef[],
) {
  const failureText = useSettingFailureText()
  const { locale } = useI18n()
  const records = useRecords()

  function recordOf(ref: PlanningSpaceRef) {
    const name = `${ref.data_scope_id}/${ref.space_key}`
    let found = records.get(name)
    if (found === undefined) {
      found = placeRecord(ref, failureText)
      records.set(name, found)
    }
    return found
  }

  const stored = computed(() => {
    const ref = space()
    return ref === null ? null : recordOf(ref)
  })
  const read = computed(() =>
    stored.value === null ? everySpace().map((ref) => recordOf(ref)) : [stored.value],
  )
  const load = async () => {
    await Promise.all(read.value.map((record) => record.load()))
  }
  // The list of spaces comes anew with every change in one of them: only a space it did not
  // have is read.
  watch(
    read,
    (next, before = []) => {
      for (const record of next) if (!before.includes(record)) void record.load()
    },
    { immediate: true },
  )

  const labels = computed(() => {
    const counts = new Map<string, number>()
    for (const { labels: own } of read.value)
      for (const [label, count] of Object.entries(own.value ?? {}))
        counts.set(label, (counts.get(label) ?? 0) + count)
    return byCount(counts, locale.value)
  })

  return {
    /** Null until it has been read, and with no space chosen. */
    place: computed(() => stored.value?.record.value ?? null),
    loadFailed: computed(() => stored.value?.loadFailed.value ?? false),
    labels,
    /** Whether the labels have been read; of all spaces, once each has answered or failed. */
    labelsRead: computed((): 'failed' | 'reading' | 'read' => {
      const left = read.value.filter((record) => record.labels.value === null)
      if (left.length === 0) return 'read'
      return left.every((record) => record.loadFailed.value) ? 'failed' : 'reading'
    }),
    load,
    choose: (place: LaunchPlace) => stored.value?.put('launch', place),
    failure: computed(() => stored.value?.failureOf('launch') ?? ''),
  }
}
