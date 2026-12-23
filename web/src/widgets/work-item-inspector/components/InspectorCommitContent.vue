<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import CommitChanges from '@/widgets/work-item-inspector/components/CommitChanges.vue'
import { hasCommitFiles } from '@/widgets/work-item-inspector/utils/commitWords.ts'
import type { AttachedCommit } from '@/widgets/work-item-inspector/utils/commitWords.ts'

import { fetchCommit } from '@/shared/api/api.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import type { ResolvedRef } from '@/shared/types/reference.ts'
import { useLoadingPresence } from '@/shared/ui/loadingPresence.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'

const props = defineProps<{
  commit: AttachedCommit
  item?: WorkItem
  space?: string
  subjectInHead?: boolean
}>()
const { t, d } = useI18n()
const browsable = computed(() => hasCommitFiles(props.commit, props.item))
const resolved = ref<ResolvedRef | null>(null)
const failed = ref(false)
const loading = ref(false)

watch(
  [() => props.commit.repository, () => props.commit.hash, browsable],
  (_key, _previous, onCleanup) => {
    resolved.value = null
    failed.value = false
    loading.value = false
    const { repository, hash } = props.commit
    if (!repository || browsable.value) return
    let current = true
    onCleanup(() => {
      current = false
    })
    loading.value = true
    fetchCommit(repository, hash)
      .then((answer) => {
        if (current) resolved.value = answer
      })
      .catch(() => {
        if (current) failed.value = true
      })
      .finally(() => {
        if (current) loading.value = false
      })
  },
  { immediate: true },
)

/**
 * The lookup said as every wait is (`loadingPresence`): nothing for a commit found quickly,
 * and once said, long enough to be read, with what was found held back meanwhile.
 */
const { shown: waitShown, held: waitHeld } = useLoadingPresence(() => loading.value)

/** The project, when it was committed, and who attached it where a person did. */
const meta = computed(() => {
  const { attached_by, committed_at, display_name } = props.commit
  const date = committed_at ? new Date(committed_at) : null
  return [
    props.subjectInHead || display_name?.toLowerCase() === props.commit.repository?.toLowerCase()
      ? null
      : display_name,
    date && !Number.isNaN(date.valueOf()) ? d(date, 'activity') : committed_at,
    attached_by === 'manual' ? t('commits.manual') : null,
  ]
    .filter(Boolean)
    .join(' · ')
})

/** What the lookup found, or why there is nothing more to show. */
const finding = computed(() => {
  if (browsable.value) return ''
  if (!props.commit.repository) return t('commits.noRepository')
  if (waitHeld.value) return waitShown.value ? t('platform.states.loading') : ''
  if (failed.value) return t('textLinks.failed')
  return resolved.value?.resolved ? '' : resolved.value?.detail || t('textLinks.commitMissing')
})
</script>
<template>
  <div
    class="peek"
    :class="{ 'has-files': browsable }"
  >
    <p
      v-if="commit.subject && !subjectInHead"
      v-tooltip.clipped="commit.subject"
      class="peek-subject"
      :class="{ 'one-line': browsable }"
    >
      {{ commit.subject }}
    </p>
    <p
      v-if="meta"
      v-tooltip.clipped="meta"
      class="peek-meta one-line"
    >
      {{ meta }}
    </p>
    <pre
      v-if="resolved?.resolved && !waitHeld"
      class="peek-detail"
      >{{ resolved.detail }}</pre>
    <CommitChanges
      v-if="browsable && commit.repository && item"
      :key="`${space}:${item.work_item_id}:${commit.repository}:${commit.hash}`"
      :repository="commit.repository"
      :space="space"
      :hash="commit.hash"
      :item="item"
    />
    <!-- Stands empty from the start of the lookup, so its word is announced when shown. -->
    <p
      v-if="finding || waitHeld"
      class="peek-meta peek-finding"
      role="status"
    >
      {{ finding }}
    </p>
  </div>
</template>

<style scoped>
.peek {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  min-width: 0;
  min-height: 0;
  overflow: auto;

  &.has-files {
    flex: 1 1 auto;
    overflow: hidden;
  }
}

.peek-subject {
  flex: none;
  margin: 0;
  font: var(--font-reading);
  overflow-wrap: anywhere;
}

.peek-meta {
  flex: none;
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}

/* One line tall before a wait's word arrives, so the word moves nothing when it does. */
.peek-finding {
  min-height: 1lh;
}

.peek-detail {
  position: relative;
  max-height: calc(20 * 1lh);
  padding: var(--space-2) var(--space-3);
  margin: 0;
  font: var(--font-code);
  background: var(--color-surface-recess);
  overflow: auto;
  border-radius: var(--radius-control);
}
</style>
