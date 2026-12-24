<script setup lang="ts">
/** Keep a recovery action with its explanation, even when the two need separate lines. */
import { useI18n } from 'vue-i18n'

import VButton from '@/shared/ui/VButton.vue'

defineProps<{ action?: string }>()
const emit = defineEmits<{ retry: [] }>()
const { t } = useI18n()
</script>

<template>
  <p
    class="result-notice"
    role="status"
  >
    <span><slot /></span>
    <VButton
      size="compact"
      @click="emit('retry')"
      >{{ action ?? t('requests.hub.resultsRetry') }}</VButton
    >
  </p>
</template>

<style scoped>
.result-notice {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
}
</style>
