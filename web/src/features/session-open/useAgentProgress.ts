import { computed, shallowRef, watch } from 'vue'
import type { Ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { useDocumentVisibility, useElementVisibility } from '@vueuse/core'

import { agentProgress } from '@/shared/api/sessionTranscriptApi.ts'
import { useSettingsStore } from '@/shared/stores/settingsStore.ts'

type Target = Parameters<typeof agentProgress>[0]

/** Only a direct child has a progress route. Never remove an ancestor from
 * a nested route to try a similarly named agent in another journal. */
export function useAgentProgress(
  region: Readonly<Ref<HTMLElement | null>>,
  current: () => Target,
  reading: () => boolean = () => true,
  ended: () => boolean = () => false,
) {
  const { t } = useI18n()
  const settings = useSettingsStore()
  const inView = useElementVisibility(region)
  const visibility = useDocumentVisibility()
  const enabled = computed(() => settings.settings.agentProgress && !current().via)
  const active = computed(
    () => enabled.value && reading() && inView.value && visibility.value === 'visible',
  )
  const progress = shallowRef<Awaited<ReturnType<typeof agentProgress>> | null>(null)
  const notice = computed(() =>
    t(
      progress.value?.state === 'unrecognized'
        ? 'transcript.unrecognized'
        : 'transcript.noProgress',
    ),
  )

  // A poll replaces every row object, even for an unchanged participant.
  const target = computed<Target>((previous) => {
    const child = current()
    return previous &&
      previous.agent_id === child.agent_id &&
      previous.session_id === child.session_id &&
      previous.client === child.client &&
      previous.via === child.via
      ? previous
      : child
  })

  watch(
    [target, enabled, active, ended],
    ([child, allowed, visible, finished], [previous], onCleanup) => {
      if (!allowed || child !== previous) progress.value = null
      if (!visible) return
      const request = new AbortController()
      let timer: ReturnType<typeof setTimeout> | undefined
      onCleanup(() => {
        request.abort()
        clearTimeout(timer)
      })
      async function read() {
        try {
          const answer = await agentProgress(child, request.signal)
          if (!request.signal.aborted) progress.value = answer
        } catch {
          if (!request.signal.aborted) progress.value = { state: 'unavailable', tools: [] }
        }
        if (!finished && !request.signal.aborted) timer = setTimeout(() => void read(), 10_000)
      }
      void read()
    },
    { immediate: true },
  )
  return { active, enabled, notice, progress }
}
