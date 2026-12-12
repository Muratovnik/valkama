<script setup lang="ts">
/**
 * The actions for a confirmed value and the notice when its refresh fails. The notice wraps
 * under the actions when both cannot fit on the same line.
 */
import RefreshFailed from '@/pages/analytics/components/RefreshFailed.vue'

defineProps<{
  /** Whether the read again failed. */
  failed: boolean
}>()
/** Read again. */
const emit = defineEmits<{ retry: [] }>()
</script>

<template>
  <div class="actions-row">
    <span class="actions-row-own">
      <slot />
    </span>
    <RefreshFailed
      :failed="failed"
      @retry="emit('retry')"
    />
  </div>
</template>

<style scoped>
.actions-row,
.actions-row-own {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-4);
  align-items: center;
  min-width: 0;
}
</style>
