import { computed, ref, shallowRef, watch } from 'vue'

export function useFilterDraft<T extends object>(
  applied: () => T,
  scope: () => string,
  write: (next: T) => void,
) {
  const open = ref(false)
  const draft = shallowRef<T>(applied())
  const keys = (left: T, right: T) => Object.keys({ ...left, ...right }) as (keyof T)[]
  const dirty = computed(() => {
    const saved = applied()
    return keys(draft.value, saved).some(
      (key) => JSON.stringify(draft.value[key]) !== JSON.stringify(saved[key]),
    )
  })

  function cancel() {
    open.value = false
    draft.value = applied()
  }

  watch(scope, cancel)
  watch(applied, (next, previous) => {
    const merged = { ...draft.value }
    for (const key of keys(previous, next)) {
      if (JSON.stringify(previous[key]) === JSON.stringify(next[key])) continue
      if (key in next) merged[key] = next[key]
      else delete merged[key]
    }
    draft.value = merged
  })

  function apply() {
    open.value = false
    write(draft.value)
  }
  return { apply, cancel, dirty, draft, open }
}
