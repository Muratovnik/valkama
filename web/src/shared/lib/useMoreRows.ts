import { computed, ref, watch } from 'vue'
import type { Ref, WatchSource } from 'vue'

export function useMoreRows<T>(rows: Ref<readonly T[]>, size: number, filters: WatchSource[]) {
  const limit = ref(size)
  watch(filters, () => {
    limit.value = size
  })
  const page = computed(() => rows.value.slice(0, limit.value))
  const nextPage = computed(() => Math.min(size, rows.value.length - page.value.length))
  function revealMore(count = size) {
    limit.value += count
  }
  return { page, nextPage, revealMore }
}
