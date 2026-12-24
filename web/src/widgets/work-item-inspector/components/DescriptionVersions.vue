<script setup lang="ts">
/** A previous description is plain text until the owner deliberately saves it again. */
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useInspectorMutation } from '@/widgets/work-item-inspector/utils/useInspectorMutation.ts'

import { fetchDescriptionVersions } from '@/shared/api/descriptionVersions.ts'
import type { DescriptionHistory } from '@/shared/api/descriptionVersions.ts'
import { updateWorkItemDescription } from '@/shared/api/planningApi.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import { failureSentence } from '@/shared/lib/failureWords.ts'
import { useMoment } from '@/shared/lib/useMoment.ts'
import FailureAnswer from '@/shared/ui/FailureAnswer.vue'
import { useLoadingPresence } from '@/shared/ui/loadingPresence.ts'
import ResultNotice from '@/shared/ui/ResultNotice.vue'
import RichText from '@/shared/ui/RichText.vue'
import VButton from '@/shared/ui/VButton.vue'
import WaitBlock from '@/shared/ui/wait/WaitBlock.vue'

const props = defineProps<{ item: WorkItem; reread: () => Promise<unknown> }>()
const { t } = useI18n()
const open = defineModel<boolean>('open', { required: true })
const loading = ref(false)
const failed = ref(false)
const history = ref<DescriptionHistory>()
const selected = ref<number>()
const { shown, held } = useLoadingPresence(() => loading.value)
const { pending, error, submit } = useInspectorMutation(
  () => props.item.work_item_id,
  () => props.reread(),
)

const attempt = ref(0)
watch([open, attempt], ([value], _, cleanup) => {
  selected.value = undefined
  loading.value = value
  failed.value = false
  history.value = undefined
  if (!value) return
  const controller = new AbortController()
  const { signal } = controller
  cleanup(() => controller.abort())
  fetchDescriptionVersions(props.item.work_item_id, signal)
    .then((data) => {
      if (!signal.aborted) history.value = data
    })
    .catch(() => {
      if (!signal.aborted) failed.value = true
    })
    .finally(() => {
      if (!signal.aborted) loading.value = false
    })
})

/** Use the revision read with the preview even if a live refresh has arrived since. */
function restore() {
  const snapshot = history.value
  const version = snapshot?.description_versions.find((entry) => entry.revision === selected.value)
  if (!version || !snapshot || snapshot.revision !== props.item.revision || pending.value) return
  const id = props.item.work_item_id
  void submit(
    () =>
      updateWorkItemDescription({
        id,
        description: version.description,
        expected_revision: snapshot.revision,
      }),
    () => {
      open.value = false
    },
  )
}
const expanded = (revision: number) => selected.value === revision
function toggleRevision(revision: number) {
  selected.value = expanded(revision) ? undefined : revision
}
const changedAt = useMoment()
const cannotRestore = (description: string) =>
  pending.value || props.item.description === description
</script>

<template>
  <div
    v-if="open"
    role="region"
    class="version-list"
    :aria-label="t('workItem.versions.heading')"
  >
    <WaitBlock
      v-if="held"
      form="rows"
      :shown="shown"
      announced
    />
    <ResultNotice
      v-else-if="failed"
      class="version-note"
      @retry="attempt += 1"
      >{{ t('workItem.versions.unavailable') }}</ResultNotice
    >
    <p
      v-else
      class="version-note"
      role="status"
    >
      <template v-if="history?.revision !== item.revision">{{
        t('workItem.versions.stale')
      }}</template>
      <template v-else-if="!history?.description_versions.length">{{
        t('workItem.versions.empty')
      }}</template>
      <template v-else>{{ t('workItem.versions.limit') }}</template>
    </p>
    <VButton
      v-if="error || (history && history.revision !== item.revision)"
      size="compact"
      @click="reread()"
      >{{ t('workItem.refreshDraft') }}</VButton
    >
    <p
      v-if="error"
      role="alert"
      class="version-note"
    >
      {{ failureSentence(error) }}
    </p>
    <FailureAnswer
      v-if="error"
      :failure="error"
    />
    <template v-if="!held && history && history.revision === item.revision">
      <div
        v-for="version in history.description_versions"
        :key="version.revision"
        class="version-entry"
      >
        <VButton
          size="compact"
          variant="text"
          :aria-expanded="expanded(version.revision)"
          :disabled="pending"
          @click="toggleRevision(version.revision)"
        >
          {{ t('workItem.versions.number', { revision: version.revision }) }}
        </VButton>
        <span class="version-note">{{
          t('workItem.versions.replaced', {
            author: version.replaced_by,
            date: changedAt(version.replaced_at),
          })
        }}</span>
        <template v-if="selected === version.revision">
          <p class="version-note">{{ t('workItem.versions.current') }}</p>
          <RichText
            tabindex="0"
            class="version-text"
            :source="item.description || t('workItem.noDescription')"
          />
          <p class="version-note">{{ t('workItem.versions.previous') }}</p>
          <RichText
            tabindex="0"
            class="version-text"
            :source="version.description || t('workItem.noDescription')"
          />
          <VButton
            variant="secondary"
            size="compact"
            :disabled="cannotRestore(version.description)"
            @click="restore"
            >{{ t('workItem.versions.restore') }}</VButton
          >
        </template>
      </div>
    </template>
  </div>
</template>

<style scoped>
.version-list,
.version-entry {
  display: grid;
  gap: var(--space-2);
  justify-items: start;
  min-width: 0;
}

.version-note {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}

.version-text {
  position: relative;
  width: 100%;
  min-width: 0;
  max-height: calc(12 * 1lh);
  padding: var(--space-2);
  margin: 0;
  font: var(--font-reading);
  background: var(--color-surface-recess);
  overflow: auto;
  border-radius: var(--radius-control);
}
</style>
