<script setup lang="ts">
/** The strip and the carried tab keep the same distinctive words and draft mark. */
import { useI18n } from 'vue-i18n'

import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VIcon from '@/shared/ui/VIcon.vue'

defineProps<{
  tab: {
    icon: string
    label: string
    name: string
    parts: readonly string[]
    dirty?: boolean
  }
  side?: string
}>()
const { t } = useI18n()
</script>

<template>
  <span class="workspace-tab">
    <VIcon
      :name="tab.icon"
      :size="16"
    />
    <span
      v-if="side"
      class="visually-hidden"
      >{{ side }}</span
    >
    <span class="visually-hidden">{{ tab.name }}</span>
    <span
      v-tooltip.clipped="tab.label"
      aria-hidden="true"
      class="workspace-label"
    >
      <span
        v-for="(part, i) in tab.parts"
        :key="i"
        class="one-line"
        >{{ part }}</span
      >
    </span>
    <template v-if="tab.dirty">
      <span aria-hidden="true">●</span>
      <span class="visually-hidden">{{ t('workspace.dirty') }}</span>
    </template>
    <VIcon
      v-if="side"
      name="split"
      :size="16"
    />
  </span>
</template>

<style scoped>
.workspace-tab {
  display: flex;
  gap: var(--space-1);
  align-items: center;
  min-width: 0;
}

.workspace-label {
  display: flex;
  min-width: 0;
  white-space: pre;

  .one-line {
    white-space: inherit;

    /* Leave a readable beginning, then give the rest to the words that
       distinguish these tabs. The second part must still fit its box. */
    &:first-child:not(:last-child) {
      flex-shrink: 10;
      min-width: min(6ch, 35%);
    }
  }
}
</style>
