import { computed } from 'vue'
import type { Ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { useJournalPoll } from '@/features/session-open/useJournalPoll.ts'

import { agentProgress } from '@/shared/api/sessionTranscriptApi.ts'
import { useSettingsStore } from '@/shared/stores/settingsStore.ts'

type Progress = Awaited<ReturnType<typeof agentProgress>>

const UNAVAILABLE: Progress = { state: 'unavailable', tools: [] }

/** Only a direct child has a progress route. Never remove an ancestor from
 * a nested route to try a similarly named agent in another journal. */
export function useAgentProgress(
  region: Readonly<Ref<HTMLElement | null>>,
  current: () => Parameters<typeof agentProgress>[0],
  reading?: () => boolean,
) {
  const { t } = useI18n()
  const settings = useSettingsStore()
  const enabled = computed(() => settings.settings.agentProgress && !current().via)
  const { active, answer: progress } = useJournalPoll(region, current, {
    allowed: () => enabled.value,
    failed: UNAVAILABLE,
    read: agentProgress,
    reading,
  })
  const notice = computed(() =>
    t(
      progress.value?.state === 'unrecognized'
        ? 'transcript.unrecognized'
        : 'transcript.noProgress',
    ),
  )
  return { active, enabled, notice, progress }
}
