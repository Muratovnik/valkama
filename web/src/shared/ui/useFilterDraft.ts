import {
  computed,
  getCurrentInstance,
  inject,
  onBeforeUnmount,
  provide,
  ref,
  shallowRef,
  watch,
} from 'vue'
import type { InjectionKey } from 'vue'

interface Changes {
  fields: object
  removed: string[]
}

const DRAFTS: InjectionKey<Map<string, Changes>> = Symbol('filter-drafts')

/** The tab owns unfinished choices, including while its board is replaced by the directory. */
export function provideFilterDrafts() {
  provide(DRAFTS, new Map())
}

function changed<T extends object>(before: T, after: T): Changes | undefined {
  const keys = Object.keys({ ...before, ...after }) as (keyof T & string)[]
  const fields: Partial<T> = {}
  const removed: string[] = []
  let dirty = false
  for (const key of keys) {
    if (JSON.stringify(before[key]) === JSON.stringify(after[key])) continue
    dirty = true
    if (key in after) fields[key] = after[key]
    else removed.push(key)
  }
  return dirty ? { fields, removed } : undefined
}

function merge<T extends object>(base: T, changes?: Changes): T {
  if (!changes) return base
  const next = { ...base, ...changes.fields }
  for (const key of changes.removed) Reflect.deleteProperty(next, key)
  return next
}

export function useFilterDraft<T extends object>(
  applied: () => T,
  scope: () => string,
  write: (next: T) => void,
) {
  const open = ref(false)
  const tab = getCurrentInstance() && inject(DRAFTS, null)
  const drafts = tab ?? new Map<string, Changes>()
  function resume(place: string, value: T) {
    const saved = drafts.get(place)
    drafts.delete(place)
    return merge(value, saved)
  }
  const draft = shallowRef<T>(resume(scope(), applied()))
  const dirty = computed(() => Boolean(changed(applied(), draft.value)))

  // Keep only the edited fields. The latest search and other choices in the address still apply.
  function remember(place: string, value: T) {
    const pending = changed(value, draft.value)
    if (pending) drafts.set(place, pending)
    else drafts.delete(place)
  }
  if (tab) onBeforeUnmount(() => remember(scope(), applied()))

  function cancel() {
    open.value = false
    draft.value = applied()
  }

  watch([scope, applied], ([place, next], [previousPlace, previous]) => {
    if (place === previousPlace) {
      draft.value = merge(draft.value, changed(previous, next))
    } else {
      remember(previousPlace, previous)
      open.value = false
      draft.value = resume(place, next)
    }
  })

  function apply() {
    open.value = false
    write(draft.value)
  }
  return { apply, cancel, dirty, draft, open }
}
