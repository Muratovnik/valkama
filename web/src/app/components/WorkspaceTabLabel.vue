<script setup lang="ts">
/** The strip and the carried tab keep the same distinctive words and draft mark. */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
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
const markedEnd = computed(() => props.tab.parts[1]?.startsWith('…'))
const qualified = computed(() => props.tab.parts[0]?.includes(' · '))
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
      :class="{ 'with-suffix': markedEnd, qualified }"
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
  /* Its hidden words are placed absolutely: held here, they scroll away with the tab. */
  position: relative;
  display: flex;
  gap: var(--space-1);
  align-items: center;
  min-width: 0;
}

.workspace-label {
  display: flex;
  min-width: 0;
  white-space: pre;

  /* The suffix starts with its own ellipsis. Keep just that one at the cut. */
  &.with-suffix .one-line:first-child {
    text-overflow: clip;
  }

  /* Keep the distinguishing end of a short session key beside the first
     different word. The longest names can still surrender the shared text. */
  &.qualified:not(.with-suffix) .one-line:last-child:not(:first-child) {
    max-width: clamp(42%, 100% - 10ch, 65%);
  }

  .one-line {
    white-space: inherit;

    /* Leave a readable beginning, then give the rest to the words that
       distinguish these tabs. The second part must still fit its box. */
    &:first-child:not(:last-child) {
      min-width: min(6ch, 35%);
    }

    &:last-child:not(:first-child) {
      flex-shrink: 0;
      max-width: 65%;
    }
  }
}
</style>
