import { computed, ref, watch } from 'vue'
import type { Ref } from 'vue'

import type { Entry } from '@/app/composables/workspaceEntry.ts'

import { provideInbox, useInbox } from '@/features/input-requests/composables/useInbox.ts'
import {
  NO_PLACE,
  readRequestsRoute,
  REQUESTS_MODULE,
  requestsRoute,
} from '@/features/input-requests/utils/requestsAddress.ts'

import type { QuestionScope } from '@/shared/api/inputRequestApi.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import { useLiveWorkStore } from '@/shared/stores/liveWorkStore.ts'

/**
 * «Needs my answer» as a section of the shell: one tab, whose address names the scope it is
 * narrowed to, its own tab and the question on show, and the inbox behind it. The inbox is the
 * shell's, so the rail's count is read with the section closed, and a draft outlives its tab.
 *
 * Every way in leads to that one tab. A place narrowed to a scope opens it at that scope; the
 * rail, a notification and the desktop shell, which speak of every space, open it as it was left
 * and drop a narrowing.
 */
export function useRequestsSection({
  active,
  read,
  ready,
  resume,
  select,
  tabs,
  updateState,
  visible,
  write,
}: {
  active: Readonly<Ref<string>>
  ready: Readonly<Ref<boolean>>
  /** The tabs without what this section adds to them: its unsent words mark its own (`dirty`). */
  tabs: Readonly<Ref<readonly Entry[]>>
  visible: Readonly<Ref<readonly string[]>>
  /** The window has a rail and a title to count in: one that shows a document alone has not. */
  read: () => boolean
  resume: (route: PlatformRoute) => void
  select: (key: string) => void
  updateState: (key: string, state: PlatformRoute['state'], mode: 'push' | 'replace') => void
  write: (route: PlatformRoute) => void
}) {
  const tab = computed(() =>
    tabs.value.find((row) => row.kind === 'module' && row.route.module_id === REQUESTS_MODULE),
  )
  const address = computed(() => readRequestsRoute(tab.value?.route ?? requestsRoute()))
  /** The same value while the address moves within one scope: a new one reads the list again. */
  const scope = computed<QuestionScope | null>((before) => {
    const next = address.value.scope
    return before && JSON.stringify(before) === JSON.stringify(next) ? before : next
  })
  const shown = computed(() =>
    Boolean(ready.value && tab.value && visible.value.includes(tab.value.key)),
  )

  const liveWork = useLiveWorkStore()
  /** The sessions that ask a person now, as `useInbox` names those its last read brought. */
  const asking = computed(() => {
    const turns = liveWork.frame?.turns
    return turns
      ? Object.entries(turns)
          .flatMap(([session, turn]) =>
            turn.state === 'waiting' && turn.wait_reason
              ? [`${session} ${turn.wait_reason} ${turn.since}`]
              : [],
          )
          .sort()
          .join('\n')
      : null
  })
  const inbox = useInbox({
    asking: () => asking.value,
    kept: () => tab.value !== undefined,
    move: (place, mode) => {
      if (tab.value) updateState(tab.value.key, requestsRoute(scope.value, place).state, mode)
    },
    narrow: (next) => {
      const { question } = address.value.place
      write(requestsRoute(next, { question: next ? null : question, tab: inbox.tab }))
    },
    open: () => shown.value,
    place: () => address.value.place,
    read,
    scope: () => scope.value,
  })
  provideInbox(inbox)

  /** The conversation opened from the section, whose reader offers the way back to it. */
  const reader = ref('')
  function open(next: QuestionScope | null = null) {
    reader.value = ''
    if (next) write(requestsRoute(next, NO_PLACE))
    else if (tab.value && scope.value) write(requestsRoute(null, address.value.place))
    else resume(requestsRoute())
  }
  watch(tabs, (rows) => {
    if (reader.value && !rows.some((row) => row.key === reader.value)) reader.value = ''
  })

  return {
    count: computed(() => inbox.count),
    /** The tab at `route` is the section's, and something typed or chosen in it is not sent. */
    dirty: ({ module_id }: PlatformRoute) => module_id === REQUESTS_MODULE && inbox.dirty,
    open,
    shown,
    /** Runs what opens a conversation, and remembers that it was opened from the section. */
    follow(show: () => void) {
      const from = tab.value !== undefined && active.value === tab.value.key
      show()
      if (from) reader.value = active.value
    },
    followed: (key: string) => reader.value === key && tab.value !== undefined,
    back() {
      reader.value = ''
      if (tab.value) select(tab.value.key)
    },
  }
}
