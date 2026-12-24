<script setup lang="ts">
/**
 * What a block of the home page holds, or what stands in its place while it cannot: a wait shows
 * the outline of what it holds, a failure says what was not read beside the way to read it again,
 * and an absence is one quiet line.
 */
import { computed } from 'vue'

import type { BlockState } from '@/pages/planning/home/homeRead.ts'

import DataEmptyState from '@/shared/ui/DataEmptyState.vue'
import { useLoadingPresence } from '@/shared/ui/loadingPresence.ts'
import ResultNotice from '@/shared/ui/ResultNotice.vue'
import WaitBlock from '@/shared/ui/wait/WaitBlock.vue'
import type { WaitForm } from '@/shared/ui/wait/waitForms.ts'

const props = defineProps<{
  empty: string
  failure: string
  form: WaitForm
  state: BlockState
}>()
const emit = defineEmits<{ retry: [] }>()
const { held, shown } = useLoadingPresence(() => props.state === 'loading')
/** Rows lie on the block's ground, and cards bring their own. */
const onGround = computed(() => props.form === 'rows')
</script>

<template>
  <div class="home-state">
    <div
      v-if="held"
      :class="{ 'state-wait': onGround }"
    >
      <WaitBlock
        :form="form"
        :shown="shown"
      />
    </div>
    <ResultNotice
      v-else-if="state === 'failed'"
      class="state-notice"
      @retry="emit('retry')"
      >{{ failure }}</ResultNotice
    >
    <div
      v-else-if="state === 'empty'"
      class="state-notice"
    >
      <DataEmptyState
        :title="empty"
        inline
      />
    </div>
    <slot v-else />
  </div>
</template>

<style scoped>
.home-state {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-3);
  align-content: start;
}

.state-wait,
.state-notice {
  padding: var(--space-3) var(--space-4);
  margin: 0;
  background: var(--color-surface);
  border-radius: var(--radius-card);
}
</style>
