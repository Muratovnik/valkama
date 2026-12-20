import { computed, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useStoredRecord, windowRecords } from '@/pages/settings/composables/useStoredRecord.ts'
import {
  applyParticipation,
  participationMatches,
  rowOf,
} from '@/pages/settings/utils/participationChanges.ts'
import type { ParticipationRow } from '@/pages/settings/utils/participationChanges.ts'

import {
  fetchParticipation,
  participationRefusal,
  writeParticipation,
} from '@/shared/api/participationApi.ts'
import type {
  Participation,
  ParticipationChange,
  ParticipationEdit,
} from '@/shared/api/participationApi.ts'
import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import { uiError, uiLoading, uiReady } from '@/shared/api/platformUiState.ts'
import type { PlatformUiState } from '@/shared/api/platformUiState.ts'
import { failureMessage, typedFailure } from '@/shared/api/typedFailure.ts'

const PANEL_PAYLOAD = true as const

interface Submission {
  change: ParticipationChange
  descriptionDraft?: string
}

type ScopeRecord = ReturnType<typeof useStoredRecord<Participation, ParticipationRow, Submission>>

const useRecords = windowRecords<ScopeRecord>()

/** Why a write did not hold: the server's words for a refusal, otherwise the product's. */
export function useSettingFailureText() {
  const { t } = useI18n()
  return (error: unknown, uncertain: boolean): string => {
    if (uncertain) return t('settings.participation.unconfirmed')
    const reason = participationRefusal(error) ?? translated(error)
    return t('settings.participation.saveFailed', { reason })
  }
  function translated(error: unknown): string {
    const message = failureMessage(typedFailure(error))
    return t(message.key, message.params ?? {})
  }
}

/**
 * The participation of the scope on show: the shared values (`space` null) or one space's.
 *
 * Each scope keeps its own record and its own queue, because a write answers with the read of
 * its own scope: a change still on its way when the person turns to the other scope lands in
 * the record it was made in. A scope is read again each time it comes on show, since a space
 * inherits the shared values and they may have changed meanwhile.
 */
export function useParticipation(space: () => PlanningSpaceRef | null) {
  const failureText = useSettingFailureText()
  const records = useRecords()

  function scopeRecord(scope: PlanningSpaceRef | null): ScopeRecord {
    function inScope(record: Participation) {
      if (record.scope !== (scope?.space_key ?? null))
        throw new Error('Unexpected participation scope')
      return record
    }
    return useStoredRecord<Participation, ParticipationRow, Submission>({
      read: () => fetchParticipation(scope).then(inScope),
      write: ({ change }) => writeParticipation(change).then(inScope),
      refused: (error) => participationRefusal(error) !== null,
      isApplied: (record, { change }) => participationMatches(record, change),
      apply: (record, { change }) => applyParticipation(record, change),
      // A row's change takes its own place: a set, a value or a label is written alone.
      slotOf: (row) => row,
      failureText,
    })
  }

  function recordOf(scope: PlanningSpaceRef | null) {
    const name = scope === null ? '' : `${scope.data_scope_id}/${scope.space_key}`
    let found = records.get(name)
    if (found === undefined) {
      found = scopeRecord(scope)
      records.set(name, found)
    }
    return found
  }

  const stored = computed<ScopeRecord>(() => recordOf(space()))
  const participation = computed<Participation | null>(() => stored.value.record.value)
  const panelState = computed<PlatformUiState<true>>(() => {
    if (stored.value.loadFailed.value && !stored.value.unconfirmed.value)
      return uiError('settings.participation.loadFailed')
    return participation.value === null ? uiLoading() : uiReady(PANEL_PAYLOAD)
  })

  watch(stored, () => void stored.value.load(), { immediate: true })

  /** Write one change of the scope on show. */
  function change(edit: ParticipationEdit, descriptionDraft?: string) {
    stored.value.put(rowOf(edit), { change: { ...edit, space: space() }, descriptionDraft })
  }

  return {
    participation,
    panelState,
    load: () => stored.value.load(),
    change,
    failedLabels: computed(() =>
      stored.value.failedChanges.value.flatMap(({ change, descriptionDraft }) =>
        'label' in change ? [{ ...change, descriptionDraft }] : [],
      ),
    ),
    failureOf: (row: ParticipationRow) => stored.value.failureOf(row),
  }
}
