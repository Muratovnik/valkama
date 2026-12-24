/**
 * The viewer's one status line: what a press here said; else whether the text shown is still the
 * file's; else an anchor the text does not have. What was done goes by itself; why something did
 * not happen stays until another press says something or another place is shown, as the shell's
 * corner keeps it (`notice.ts`): gone in five seconds, it went while it was read.
 */
import { computed, nextTick, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { useTimeoutFn } from '@vueuse/core'

import type { DocumentView } from '@/widgets/document-viewer/composables/useDocumentView.ts'

import type { NoticeKind } from '@/shared/lib/notice.ts'

/** How long what a press did stays said, before the line goes back to what stands. */
const SAID_FOR_MS = 5000

export function useViewerStatus(view: DocumentView, targetProblem: () => string) {
  const { t, d } = useI18n()
  const { staleness } = view
  const said = ref('')
  const refused = ref(false)
  const quiet = useTimeoutFn(
    () => {
      said.value = ''
    },
    SAID_FOR_MS,
    { immediate: false },
  )

  /** Emptied first, so that the same words said twice are announced twice. */
  async function say(message: string, kind: NoticeKind) {
    quiet.stop()
    said.value = ''
    await nextTick()
    said.value = message
    refused.value = kind === 'refused'
    if (kind === 'done') quiet.start()
  }

  const staleWords = computed(() => {
    const stale = staleness.value
    if (!stale) return ''
    if (stale.kind === 'changed') {
      const at = new Date(stale.at)
      const time = Number.isNaN(at.valueOf()) ? stale.at : d(at, 'clock')
      return t('documentLinks.viewer.changed', { time })
    }
    return stale.kind === 'deleted'
      ? t('documentLinks.viewer.deleted')
      : t('documentLinks.viewer.rereadFailed')
  })
  const status = computed(
    () => said.value || [staleWords.value, targetProblem()].filter(Boolean).join(' · '),
  )

  return {
    said,
    say,
    status,
    isQuiet: computed(() => status.value === ''),
    /** A refusal and a text that may no longer be the file's warn; anything else is a report. */
    warns: computed(() =>
      said.value ? refused.value : staleWords.value !== '' && staleness.value?.kind !== 'changed',
    ),
  }
}
