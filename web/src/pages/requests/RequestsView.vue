<script setup lang="ts">
/**
 * «Needs my answer» as a section: what waits for the owner (`RequestInbox`), joined with what the
 * sessions bring, those waiting in their client, their results not opened yet, and what changed
 * in the spaces. It draws the shell's inbox (`useSharedInbox`), so closing its tab costs nothing.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import RequestInbox from '@/features/input-requests/components/RequestInbox.vue'
import { useSharedInbox } from '@/features/input-requests/composables/useInbox.ts'
import type { TabCount } from '@/features/input-requests/utils/inboxTabs.ts'
import SpaceChanges from '@/features/session-open/SpaceChanges.vue'
import TurnResults from '@/features/session-open/TurnResults.vue'
import WaitingSessions from '@/features/session-open/WaitingSessions.vue'

import type { PlanningTarget } from '@/shared/api/planningTarget.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'

const props = defineProps<{ primaryScopeId?: string }>()
const emit = defineEmits<{
  open: [route: PlatformRoute]
  select: [target: PlanningTarget & { step?: string }]
}>()
const { t } = useI18n()
const inbox = useSharedInbox()
// Neither the journal nor the turn receipts can be read for an attached store.
const outside = computed(() =>
  Boolean(inbox.scope?.space && inbox.scope.space.data_scope_id !== props.primaryScopeId),
)
const boardScope = computed(() => {
  if (!inbox.scope?.ownQuestionsOnly) return inbox.scope
  const { space, project, labels, kinds } = inbox.scope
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
// Back on the section, what is new is read again, as the questions are.
watch(
  () => inbox.active,
  (shown) => {
    if (shown) refreshNews()
  },
)
</script>

<template>
  <RequestInbox
    class="requests-view"
    :inbox="inbox"
    :news="news"
    :news-outside="outside"
    @open="emit('open', $event)"
    @refresh-news="refreshNews"
    @select="emit('select', $event)"
  >
    <template #sessions="{ sessions }">
      <WaitingSessions
        :sessions="sessions"
        @select="emit('select', $event)"
      />
    </template>
    <template #news>
      <p
        v-if="outside"
        role="status"
      >
        {{ t('requests.hub.newsOnlyPrimary') }}
      </p>
      <template v-else>
        <SpaceChanges
          v-if="primaryScopeId"
          ref="changes"
          :scope="boardScope"
          :store="primaryScopeId"
          @count="changeCount = $event"
          @open="emit('open', $event)"
        />
        <TurnResults
          ref="results"
          :scope="boardScope"
          @count="resultCount = $event"
        />
      </template>
    </template>
  </RequestInbox>
</template>

<style scoped>
/* What hangs over the section's edge, as the chevrons of its tabs do, reads its inset there. */
.requests-view {
  --space-dialog-inset: var(--size-page-inset);
  --space-strip-before: 0px;

  padding: var(--space-4) var(--space-dialog-inset) var(--space-3);

  @container workspace (width <= 696px) {
    padding-block-end: var(--space-2);
  }
}
</style>
