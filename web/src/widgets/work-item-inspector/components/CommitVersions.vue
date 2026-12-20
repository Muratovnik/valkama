<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { fetchCommit } from '@/shared/api/api.ts'
import DialogFrame from '@/shared/ui/DialogFrame.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'

const props = defineProps<{ hash: string; repository: string; base?: string }>()
const { t } = useI18n()
const versions = computed(() => {
  const revision = {
    hash: props.hash,
    label: t(props.base === '' ? 'commits.initial' : 'commits.revision'),
  }
  return props.base ? [{ hash: props.base, label: t('commits.parent') }, revision] : [revision]
})
type Version = { hash: string; label: string }
const selected = ref<Version>()
const result = ref('')
const shortHash = (value: string) => value.slice(0, 12)
const labelOf = (version: Version) => t('commits.show', { commit: version.hash })
async function show(version: Version) {
  selected.value = { ...version }
  const current = selected.value
  result.value = t('platform.states.loading')
  try {
    const answer = await fetchCommit(props.repository, version.hash)
    if (selected.value === current)
      result.value = answer.resolved ? answer.detail : answer.detail || t('commits.versionMissing')
  } catch {
    if (selected.value === current) result.value = t('commits.versionMissing')
  }
}
</script>
<template>
  <div class="versions">
    <VButton
      v-for="version in versions"
      :key="version.hash"
      v-tooltip="labelOf(version)"
      size="inline"
      variant="text"
      @click="show(version)"
    >
      {{ version.label }} <code>{{ shortHash(version.hash) }}</code>
    </VButton>
    <DialogFrame
      v-if="selected"
      :open="true"
      :as-form="false"
      :title="selected.label"
      :context="repository"
      :close-label="t('drawer.close')"
      @close="selected = undefined"
    >
      <code class="detail">{{ selected.hash }}</code>
      <pre
        class="detail"
        role="status"
        >{{ result }}</pre>
    </DialogFrame>
  </div>
</template>
<style scoped>
.versions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-3);
  min-width: 0;
}

.detail {
  font: var(--font-code);
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
</style>
