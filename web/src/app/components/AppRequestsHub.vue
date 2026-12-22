<script setup lang="ts">
/**
 * What waits for the owner, every space's or one scope's (`scope`), with a document opened from
 * one question standing beside them. It joins the questions with what the sessions bring: those
 * waiting in their client, their results not opened yet, and what changed in the spaces.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import DocumentViewer from '@/widgets/document-viewer/components/DocumentViewer.vue'
import { useDocumentPane } from '@/widgets/document-viewer/composables/useDocumentPanes.ts'

import InputRequestsHub from '@/features/input-requests/components/InputRequestsHub.vue'
import type { TabCount } from '@/features/input-requests/components/RequestInbox.vue'
import type { PendingCount } from '@/features/input-requests/composables/useInputRequests.ts'
import SpaceChanges from '@/features/session-open/SpaceChanges.vue'
import TurnResults from '@/features/session-open/TurnResults.vue'
import WaitingSessions from '@/features/session-open/WaitingSessions.vue'

import type { QuestionScope } from '@/shared/api/inputRequestApi.ts'
import type { PlanningTarget } from '@/shared/api/planningTarget.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import { useLiveWorkStore } from '@/shared/stores/liveWorkStore.ts'
import { provideOverlayScope } from '@/shared/ui/overlayScope.ts'

const props = defineProps<{
  open: boolean
  primaryScopeId?: string
  scope?: QuestionScope | null
  suspended?: boolean
}>()
const emit = defineEmits<{
  close: []
  count: [value: PendingCount | null]
  narrow: [scope: QuestionScope | null]
  open: [route: PlatformRoute]
  select: [target: PlanningTarget]
}>()

provideOverlayScope(() => Boolean(props.suspended))
const { t } = useI18n()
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
// Neither the journal nor the turn receipts can be read for an attached store.
const outside = computed(() =>
  Boolean(props.scope?.space && props.scope.space.data_scope_id !== props.primaryScopeId),
)
const boardScope = computed(() => {
  const scope = props.scope
  if (!scope?.ownQuestionsOnly) return scope ?? null
  const { space, project, labels, kinds } = scope
  return { space, project, labels, kinds }
})
const resultCount = ref<TabCount | null>(null)
const changeCount = ref<TabCount | null>(null)
const results = ref<InstanceType<typeof TurnResults> | null>(null)
const changes = ref<InstanceType<typeof SpaceChanges> | null>(null)
function refreshNews() {
  results.value?.refresh()
  changes.value?.refresh()
}
/** Both together; with one of them unread, what the other found is the least there is. */
const news = computed<TabCount | null>(() => {
  if (outside.value) return { value: null, incomplete: true }
  if (!resultCount.value || !changeCount.value) return null
  const parts = [resultCount.value, changeCount.value]
  const read = parts.flatMap(({ value }) => (value === null ? [] : [value]))
  return {
    value: read.length ? read.reduce((sum, value) => sum + value, 0) : null,
    incomplete: read.length < parts.length || parts.some(({ incomplete }) => incomplete),
  }
})
watch(
  () => props.open,
  () => {
    resultCount.value = null
    changeCount.value = null
  },
)
const documentBeside = useDocumentPane('hub', () => t('requests.title'))
</script>

<template>
  <InputRequestsHub
    :open="open"
    :scope="scope"
    :asking="asking"
    :news="news"
    :news-outside="outside"
    :pane="documentBeside.pane"
    @narrow="emit('narrow', $event)"
    @close="emit('close')"
    @select="(target) => emit('select', target)"
    @open="(route) => emit('open', route)"
    @count="(count) => emit('count', count)"
    @refresh-news="refreshNews"
    @pane-close="documentBeside.close"
    @pane-fit="documentBeside.stand"
  >
    <template #sessions="{ sessions }">
      <WaitingSessions
        :sessions="sessions"
        @select="(target) => emit('select', target)"
      />
    </template>
    <template #news>
      <p
        v-if="outside"
        role="status"
      >
        {{ t('requests.hub.newsOnlyPrimary') }}
      </p>
      <template v-else-if="open">
        <SpaceChanges
          v-if="primaryScopeId"
          ref="changes"
          :scope="boardScope"
          :store="primaryScopeId"
          @count="changeCount = $event"
          @open="(route) => emit('open', route)"
        />
        <TurnResults
          ref="results"
          :scope="boardScope"
          @count="resultCount = $event"
        />
      </template>
    </template>
    <template #pane>
      <DocumentViewer
        v-if="documentBeside.view"
        :view="documentBeside.view"
        beside
      />
    </template>
  </InputRequestsHub>
</template>
