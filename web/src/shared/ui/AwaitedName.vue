<script setup lang="ts">
/**
 * A name that is still being read. What is known meanwhile holds its place and is kept from sight:
 * shown, those words turned into the name before the eyes, a task's title into its conversation's.
 * A read that lasts draws the outline every wait has over that place, after half a second or, where
 * the host has waited already, at once (`late`).
 */
import { computed } from 'vue'

const props = defineProps<{ waiting: boolean | 'late' }>()
const overdue = computed(() => props.waiting === 'late')
/** Absent once the name is known: a mark of what is no more says nothing. */
const mark = computed(() => (props.waiting ? true : undefined))
</script>

<template>
  <span
    class="awaited-name"
    data-part="awaited-name"
    :data-waiting="mark"
    :class="{ waiting: mark, overdue }"
    ><span class="awaited-words"><slot /></span
    ><span
      v-if="mark"
      class="awaited-place"
      aria-hidden="true"
      ><span class="awaited-mark wait-breath" /></span
  ></span>
</template>

<style scoped src="@/shared/ui/wait/waitBreath.css"></style>
<style scoped>
.waiting {
  position: relative;
  display: inline-block;
  max-width: 100%;

  & .awaited-words {
    opacity: 0;
  }
}

.awaited-place {
  position: absolute;
  inset: 0;
  display: grid;
  align-items: center;
  animation: awaited-place var(--duration-surface) 0.5s backwards;
  pointer-events: none;

  .overdue > & {
    animation-delay: 0s;
  }
}

.awaited-mark {
  block-size: var(--space-3);
  background: var(--color-rule-strong);
  border-radius: var(--radius-status);
}

@keyframes awaited-place {
  from {
    opacity: 0;
  }
}
</style>
