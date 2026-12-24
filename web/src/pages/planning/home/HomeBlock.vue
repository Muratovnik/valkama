<script setup lang="ts">
/**
 * One block of the home page: its heading with the way on, and what it holds. Each block reads
 * on its own, so each waits, is empty and fails on its own, in the place its rows would stand:
 * a wait shows the outline of rows after the delay every wait has, a failure says what was not
 * read beside the way to read it again, and an absence is one quiet line.
 */
import { computed, useId } from 'vue'

import ResultNotice from '@/features/session-open/ResultNotice.vue'

import DataEmptyState from '@/shared/ui/DataEmptyState.vue'
import { useLoadingPresence } from '@/shared/ui/loadingPresence.ts'
import SectionHeading from '@/shared/ui/SectionHeading.vue'
import WaitOutline from '@/shared/ui/WaitOutline.vue'
import WaitStatus from '@/shared/ui/WaitStatus.vue'

const props = defineProps<{
  empty: string
  failure: string
  state: 'empty' | 'failed' | 'loading' | 'ready'
  title: string
}>()
const emit = defineEmits<{ retry: [] }>()
const headingId = useId()
/** Absent rather than false: a block at rest is not one that has been busy. */
const busy = computed(() => props.state === 'loading' || undefined)
const { held, shown } = useLoadingPresence(() => props.state === 'loading')
</script>

<template>
  <section
    class="home-block"
    :aria-labelledby="headingId"
    :aria-busy="busy"
  >
    <header class="block-head">
      <SectionHeading
        :id="headingId"
        level="panel"
        >{{ title }}</SectionHeading
      >
      <slot name="action" />
    </header>
    <WaitStatus :shown="shown" />
    <div
      v-if="held"
      class="block-wait"
    >
      <WaitOutline
        v-if="shown"
        layout="list"
      />
    </div>
    <ResultNotice
      v-else-if="state === 'failed'"
      class="block-notice"
      @retry="emit('retry')"
      >{{ failure }}</ResultNotice
    >
    <div
      v-else-if="state === 'empty'"
      class="block-notice"
    >
      <DataEmptyState
        :title="empty"
        inline
      />
    </div>
    <slot v-else />
  </section>
</template>

<style scoped>
.home-block {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-3);
  align-content: start;
}

.block-head {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-4);
  justify-content: space-between;
  align-items: center;
  min-height: var(--size-control-height);
}

.block-wait,
.block-notice {
  padding: var(--space-3) var(--space-4);
  margin: 0;
  background: var(--color-surface);
  border-radius: var(--radius-card);
}

/* The room of five rows, so what comes after the block hardly moves once they are read. */
.block-wait {
  min-height: 280px;
}
</style>
