import { inject, provide, ref, watch } from 'vue'
import type { InjectionKey } from 'vue'

import { fetchMemoryProviders } from '@/shared/api/memoryApi.ts'
import type { MemoryProvider } from '@/shared/api/memoryApi.ts'

type MemorySource = ReturnType<typeof readMemorySource>

const MEMORY_SOURCE: InjectionKey<MemorySource> = Symbol('memory-source')
const DEFAULT_PROJECT: InjectionKey<() => boolean> = Symbol('memory-default-project')

/**
 * Whether the cards a host opens search the space's default project, as its scope narrows to
 * none. The host knows its scope; the card only the project it was handed.
 */
export function provideDefaultProject(defaultProject: () => boolean) {
  provide(DEFAULT_PROJECT, defaultProject)
}

/** Whether this card's project is its space's default one; no host says so, and it is not. */
export function useDefaultProject(): () => boolean {
  return inject(DEFAULT_PROJECT, () => false)
}

/**
 * Which knowledge source answers for a project, read for as long as its holder lives.
 *
 * Memory read it when it was shown, so it was shown without its source and then filled the
 * source in: one line saying it was being checked, then the provider and its path in its
 * place, and the card's sections, sticking above it, moved for a frame and moved back. A
 * card reads it as it opens instead, as it reads its attempts, so the section stands whole
 * on the frame it is chosen; a Memory with no card around it reads it for itself.
 */
function readMemorySource(projectId: () => string) {
  const located = ref<MemoryProvider>()
  const loading = ref(false)
  const failed = ref(false)
  let request = 0

  async function load(project = projectId()) {
    const asked = ++request
    failed.value = false
    loading.value = Boolean(project)
    if (!project) return
    try {
      const answer = await fetchMemoryProviders()
      if (asked === request)
        located.value = answer.providers.find((entry) => entry.project_id === project)
    } catch {
      if (asked === request) failed.value = true
    } finally {
      if (asked === request) loading.value = false
    }
  }

  watch(
    projectId,
    (project, _previous, onCleanup) => {
      onCleanup(() => {
        request += 1
      })
      located.value = undefined
      void load(project)
    },
    { immediate: true },
  )
  return { failed, load, loading, located }
}

/** The card's own read, for its Memory section whenever that is shown. */
export function provideMemorySource(projectId: () => string) {
  provide(MEMORY_SOURCE, readMemorySource(projectId))
}

/** The read of the card around this section, or one of its own where there is no card. */
export function useMemorySource(projectId: () => string) {
  return inject(MEMORY_SOURCE, null) ?? readMemorySource(projectId)
}

/** The reasons the server gives for a project it cannot search, by the code it sends. */
const GAP_CODES = new Set(['knowledge_root_absent', 'project_unmapped', 'project_unregistered'])

/**
 * Why a project's documents cannot be searched, in the reader's language, by the server's code.
 * Its sentence is English: for a code this view does not know, the view says only that the
 * provider does not answer, beside its link to Diagnostics, which explains it.
 */
export function memorySourceGap(t: (key: string) => string, code: string | undefined) {
  return t(code && GAP_CODES.has(code) ? `memory.gap.${code}` : 'memory.unavailable')
}
