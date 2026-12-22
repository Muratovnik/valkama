<script setup lang="ts">
/**
 * «Needs my answer» in its dialog: what waits for the owner (`RequestInbox`), every space's, or
 * what one space's board holds when the window was opened from a place narrowed to it (`scope`),
 * narrowed to its project too when the place was, and to the tasks of the Volumes page's kind and
 * label when the page has them. Findings always cover each space's whole stack.
 *
 * The dialog's head holds what is not about one question: the way through those that wait, and
 * the one command to read again, which reads what the tab on show holds. The subtitle says the
 * narrowing in words, and is not there without one. The rail's count is always every space's.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import RequestInbox from '@/features/input-requests/components/RequestInbox.vue'
import type { TabCount } from '@/features/input-requests/components/RequestInbox.vue'
import RequestNavigator from '@/features/input-requests/components/RequestNavigator.vue'
import { useInbox } from '@/features/input-requests/composables/useInbox.ts'
import type { PendingCount } from '@/features/input-requests/composables/useInputRequests.ts'
import { questionScopeWords } from '@/features/input-requests/utils/questionScopeWords.ts'

import type { QuestionScope } from '@/shared/api/inputRequestApi.ts'
import type { PlanningTarget } from '@/shared/api/planningTarget.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import { moveFocus } from '@/shared/lib/moveFocus.ts'
import { DIALOG_ROOM_BESIDE_DOCUMENT } from '@/shared/lib/shellLayout.ts'
import { useSpaceNames } from '@/shared/lib/spaceNames.ts'
import DialogFrame from '@/shared/ui/DialogFrame.vue'
import type { OverlayPaneNames, PaneFit } from '@/shared/ui/overlayPanes.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = withDefaults(
  defineProps<{
    open: boolean
    /** The sessions waiting in their client by the live stream; null while it has said nothing. */
    asking?: string | null
    /** How much is new, which the host reads. */
    news?: TabCount | null
    /** What is new cannot be read for this scope, so there is nothing to read again. */
    newsOutside?: boolean
    pane?: OverlayPaneNames | null
    /** The space and its project, or every space, and the tasks whose questions the list shows. */
    scope?: QuestionScope | null
  }>(),
  { asking: null, news: null, pane: null, scope: null },
)
const emit = defineEmits<{
  'close': []
  'count': [value: PendingCount | null]
  'narrow': [scope: QuestionScope | null]
  'open': [route: PlatformRoute]
  'pane-close': []
  'pane-fit': [fit: PaneFit | null]
  'refresh-news': []
  'select': [target: PlanningTarget]
}>()
const { t } = useI18n()
const inbox = useInbox({
  asking: () => props.asking,
  open: () => props.open,
  scope: () => props.scope,
})
const spaces = useSpaceNames()
const subtitle = computed(() => questionScopeWords(props.scope, spaces.value, t).subtitle)

const refreshButton = ref<InstanceType<typeof VButton> | null>(null)
const refreshHint = computed(() =>
  t(inbox.tab === 'news' ? 'requests.hub.refreshNews' : 'requests.hub.refreshLists'),
)
const refreshable = computed(() => inbox.tab !== 'news' || !props.newsOutside)
function focusRefresh() {
  moveFocus(refreshButton.value?.$el as HTMLElement | undefined)
}
/** Questions and findings share a read; what is new is the host's. */
function refresh() {
  if (inbox.tab === 'news') {
    emit('refresh-news')
    return
  }
  if (inbox.inList) inbox.list?.expectRefresh?.()
  inbox.refresh()
}
watch(
  () => inbox.count,
  (value) => emit('count', value),
  { immediate: true },
)
</script>

<template>
  <DialogFrame
    placement="start"
    :open="open"
    :title="t('requests.title')"
    :subtitle="subtitle"
    :close-label="t('requests.close')"
    :pane="pane"
    :pane-room="DIALOG_ROOM_BESIDE_DOCUMENT"
    steady-scroll
    @close="emit('close')"
    @pane-close="emit('pane-close')"
    @pane-fit="(fit) => emit('pane-fit', fit)"
  >
    <RequestInbox
      :inbox="inbox"
      :news="news"
      :scope="scope"
      @empty="focusRefresh"
      @narrow="emit('narrow', $event)"
      @open="emit('open', $event)"
      @select="emit('select', $event)"
    >
      <template #sessions="{ sessions }">
        <slot
          name="sessions"
          :sessions="sessions"
        />
      </template>
      <template #news>
        <slot name="news" />
      </template>
    </RequestInbox>
    <template #tools>
      <VButton
        v-if="refreshable"
        ref="refreshButton"
        v-tooltip.detail="refreshHint"
        variant="ghost"
        :aria-label="t('requests.refresh')"
        icon
        @click="refresh"
      >
        <VIcon name="refresh" />
      </VButton>
    </template>
    <template #actions="{ scroller }">
      <RequestNavigator
        v-if="inbox.steps > 1"
        :scroller="scroller"
        :total="inbox.steps"
      />
    </template>
    <template #pane>
      <slot name="pane" />
    </template>
  </DialogFrame>
</template>
