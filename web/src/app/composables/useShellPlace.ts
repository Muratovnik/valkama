import { computed } from 'vue'
import type { Ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { useWindowIcon } from '@/app/composables/requestWindowIcon.ts'
import { conversationWindowTitle, useWindowTitle } from '@/app/composables/requestWindowTitle.ts'
import type { Entry } from '@/app/composables/workspaceEntry.ts'

import type { PendingCount } from '@/features/input-requests/composables/useInputRequests.ts'

import type { ModuleId } from '@/shared/api/platformModuleContract.ts'
import { cardNaming } from '@/shared/lib/shownCardTitle.ts'

/** Where the reader stands, as the rail marks it, the bar titles it and the window names it. */
export function useShellPlace(shell: {
  activeModule: Readonly<Ref<ModuleId>>
  /** What waits for an answer, which the window says before its name and on its icon. */
  count: Readonly<Ref<PendingCount | null>>
  current: Readonly<Ref<Entry | undefined>>
  /** The address read on its own page, which names its window itself. */
  documentPage: Readonly<Ref<unknown>>
  entryRestorePending: Readonly<Ref<boolean>>
  item: Readonly<Ref<Parameters<typeof cardNaming>[0]>>
  moduleTitle: Readonly<Ref<string>>
  routeFailure: Readonly<Ref<string>>
  routeUnavailable: Readonly<Ref<{ reason: string } | null>>
  workItemLink: Readonly<Ref<string | null>>
}) {
  const { t } = useI18n()
  // A missing address must not mark the default module as active.
  const routeLost = computed(
    () =>
      Boolean(shell.routeFailure.value) ||
      shell.routeUnavailable.value?.reason === 'unknown-module',
  )
  // Wait for the remembered address before naming a restored module.
  const currentModule = computed(() =>
    routeLost.value ||
    shell.workItemLink.value !== null ||
    shell.entryRestorePending.value ||
    shell.current.value?.kind === 'conversation' ||
    shell.current.value?.kind === 'link'
      ? null
      : shell.activeModule.value,
  )
  const contextTitle = computed(() => {
    if (shell.workItemLink.value !== null) return t('workItemLink.contextTitle')
    if (shell.entryRestorePending.value) return ''
    return routeLost.value ? t('platform.route.lostTitle') : shell.moduleTitle.value
  })
  useWindowTitle(shell.count, () => {
    return shell.documentPage.value === null
      ? (cardNaming(shell.item.value) ??
          conversationWindowTitle(shell.current.value, t('transcript.title')) ??
          contextTitle.value)
      : null
  })
  useWindowIcon(shell.count)
  return { contextTitle, currentModule }
}
