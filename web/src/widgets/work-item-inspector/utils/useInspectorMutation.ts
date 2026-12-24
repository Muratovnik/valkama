import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { until } from '@vueuse/core'

import { useCardWrite } from '@/widgets/work-item-inspector/utils/cardWrite.ts'

import { writeFailure } from '@/entities/work-item/utils/writeFailure.ts'

import { planningRefusal } from '@/shared/api/planningApi.ts'
import { typedFailure } from '@/shared/api/typedFailure.ts'
import { saidWithin } from '@/shared/lib/failureWords.ts'
import type { FailureWords } from '@/shared/lib/failureWords.ts'

/**
 * A write of a card's section, and why the last one did not go through.
 *
 * `pending` holds from the press until the card has been read again after a write that went
 * through, as the card's own writes hold (`useInspectorWrites`): until then the card still
 * shows what the write changed as it was — a thread still marked, a report not yet the
 * outcome — and a control enabled over it would send the same write a second time.
 *
 * Asked for while the card's own write is under way, it waits that one out and is sent then, so
 * `operation` reads the revision it writes on as it runs, not before.
 */
export function useInspectorMutation(identity: () => string, reread: () => Promise<unknown>) {
  const { t } = useI18n()
  const cardWrite = useCardWrite()
  const pending = ref(false)
  const errorKey = ref('')
  /**
   * Why the server refused the write, for something other than a newer revision — a length
   * limit, a closed item — which the generic "could not be saved" sentence used to stand in for.
   */
  const errorReason = ref<FailureWords>('')
  /** Why the last write did not go through, as one sentence; empty when it did. */
  const error = computed(() =>
    errorKey.value
      ? saidWithin(errorReason.value, (reason) =>
          [t(errorKey.value), reason].filter(Boolean).join(' '),
        )
      : '',
  )
  function clearError() {
    errorKey.value = ''
    errorReason.value = ''
  }
  let generation = 0
  watch(
    identity,
    () => {
      generation += 1
      clearError()
    },
    { flush: 'sync' },
  )
  onBeforeUnmount(() => {
    generation += 1
  })
  /**
   * Answers once the wait has ended, whether the write went through: what it disabled can take
   * focus again from then on.
   */
  async function submit<T>(
    operation: () => Promise<T>,
    accepted: (result: T) => void = () => {},
  ): Promise<boolean> {
    if (pending.value) return false
    const target = generation
    pending.value = true
    clearError()
    try {
      if (cardWrite.value) await until(cardWrite).toBe(false)
      if (target !== generation) return false
      const result = await operation()
      if (target !== generation) return false
      accepted(result)
      await reread()
      return true
    } catch (error) {
      if (target !== generation) return false
      const failure = typedFailure(error, 'mutation_failed')
      const refusal = planningRefusal(error)
      const conflict = failure.status === 409 && refusal?.code !== 'workflow_guard'
      errorKey.value = conflict ? 'workItem.editConflict' : 'workItem.editFailed'
      errorReason.value =
        refusal && !conflict && refusal.code !== 'unavailable' ? writeFailure(error, t) : ''
      return false
    } finally {
      pending.value = false
    }
  }
  return { pending, error, submit, clearError }
}
