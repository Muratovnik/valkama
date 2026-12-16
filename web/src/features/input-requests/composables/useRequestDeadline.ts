import { effectScope, ref, watch } from 'vue'
import type { Ref } from 'vue'

import { createSharedComposable, useIntervalFn, useTimestamp } from '@vueuse/core'

import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'

/** All pending deadlines share the second hand. A list without a deadline needs no ticks. */
const useSeconds = createSharedComposable(() =>
  useTimestamp({ scheduler: (tick) => useIntervalFn(tick, 1000) }),
)

export function useRequestDeadline(request: Ref<InputRequestEntry['request']>) {
  const pastDue = ref(false)
  watch(
    [() => request.value.expires_at, () => request.value.status],
    ([expires, status], _, cleanup) => {
      const deadline = expires ? Date.parse(expires) : Number.NaN
      pastDue.value = deadline <= Date.now()
      if (status !== 'pending' || !Number.isFinite(deadline) || pastDue.value) return

      // Subscribe only until this deadline passes, changes or leaves the list.
      const scope = effectScope()
      cleanup(() => scope.stop())
      scope.run(() => {
        watch(useSeconds(), (now) => {
          if (now < deadline) return
          pastDue.value = true
          scope.stop()
        })
      })
    },
    { immediate: true },
  )
  return pastDue
}
