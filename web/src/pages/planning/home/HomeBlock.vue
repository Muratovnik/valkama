<script setup lang="ts">
/**
 * One block of the home page: its heading with the way on, and what it holds. Each block reads
 * on its own, so each waits, is empty and fails on its own, in the place its rows would stand
 * (`HomeState`). A block of several lists, each with its own read, names no state: its lists do.
 */
import { useId } from 'vue'

import type { BlockState } from '@/pages/planning/home/homeRead.ts'
import HomeState from '@/pages/planning/home/HomeState.vue'

import SectionHeading from '@/shared/ui/SectionHeading.vue'
import type { WaitForm } from '@/shared/ui/wait/waitForms.ts'

withDefaults(
  defineProps<{
    title: string
    empty?: string
    failure?: string
    form?: WaitForm
    room?: string
    state?: BlockState
  }>(),
  { empty: '', failure: '', form: 'rows', room: '', state: undefined },
)
const emit = defineEmits<{ retry: [] }>()
const headingId = useId()
</script>

<template>
  <section
    class="home-block"
    :aria-labelledby="headingId"
  >
    <header class="block-head">
      <SectionHeading
        :id="headingId"
        level="panel"
        >{{ title }}</SectionHeading
      >
      <slot name="action" />
    </header>
    <HomeState
      v-if="state"
      :empty="empty"
      :failure="failure"
      :form="form"
      :room="room"
      :state="state"
      @retry="emit('retry')"
    >
      <slot />
    </HomeState>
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
</style>
