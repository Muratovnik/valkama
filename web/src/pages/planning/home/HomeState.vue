<script setup lang="ts">
/**
 * What a block of the home page holds, or what stands in its place while it cannot: a wait shows
 * the outline of what it holds, a failure says what was not read beside the way to read it again,
 * and an absence is one quiet line. A wait takes the height the block stood at last (`vWaitRoom`),
 * so the blocks under it wait in their own places.
 */
import { computed } from 'vue'

import type { BlockState } from '@/pages/planning/home/homeRead.ts'

import DataEmptyState from '@/shared/ui/DataEmptyState.vue'
import { useLoadingPresence } from '@/shared/ui/loadingPresence.ts'
import ResultNotice from '@/shared/ui/ResultNotice.vue'
import WaitBlock from '@/shared/ui/wait/WaitBlock.vue'
import type { WaitForm } from '@/shared/ui/wait/waitForms.ts'
import { vWaitRoom } from '@/shared/ui/wait/waitRoom.ts'

const props = defineProps<{
  empty: string
  failure: string
  form: WaitForm
  /** Which block of the page this is, for the height it stood at. */
  room: string
  state: BlockState
}>()
const emit = defineEmits<{ retry: [] }>()
const { held, shown } = useLoadingPresence(() => props.state === 'loading')
/** Rows lie on the block's ground, and cards bring their own. */
const onGround = computed(() => props.form === 'rows')
const place = computed(() => ({ name: `home-${props.room}`, waiting: held.value }))
</script>

<template>
  <div
    v-wait-room="place"
    class="home-state"
    :class="{ 'state-waits': held }"
  >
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

/* A wait's ground fills the height kept for it, and an outline taller than that ends there. */
.state-waits {
  align-content: stretch;
  overflow: clip;
}

.state-wait,
.state-notice {
  padding: var(--space-3) var(--space-4);
  margin: 0;
  background: var(--color-surface);
  border-radius: var(--radius-card);
}
</style>
