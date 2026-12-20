<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import VButton from '@/shared/ui/VButton.vue'

const props = defineProps<{ stale: boolean; session?: boolean }>()
const emit = defineEmits<{ retry: [] }>()
const { t } = useI18n()
const message = computed(() => {
  if (props.stale) return t('workItem.usage.staleSession')
  return t(props.session ? 'workItem.usage.failedSession' : 'workItem.usage.failed')
})
</script>

<template>
  <p
    class="work-usage-failed"
    role="alert"
  >
    <span>{{ message }}</span>
    <VButton
      variant="ghost"
      size="inline"
      @click="emit('retry')"
    >
      {{ t('platform.actions.retry') }}
    </VButton>
  </p>
</template>

<style scoped>
.work-usage-failed {
  display: flex;
  flex-wrap: wrap;
  grid-column: 1 / -1;
  gap: var(--space-2);
  align-items: center;
  min-width: 0;
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}
</style>
