<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import VButton from '@/shared/ui/VButton.vue'

defineProps<{ part: 'status' | 'warning' | 'retry'; action?: string; warning?: string }>()
const emit = defineEmits<{ acknowledge: [] }>()
const { t } = useI18n()
</script>

<template>
  <div
    v-if="part === 'status'"
    role="status"
  >
    {{ t('dialogWrite.waiting') }}
  </div>
  <p
    v-else-if="part === 'warning'"
    class="write-notice"
    role="alert"
  >
    {{ warning || t('dialogWrite.unconfirmed') }}
  </p>
  <VButton
    v-else
    type="button"
    @click="emit('acknowledge')"
  >
    {{ action || t('dialogWrite.acknowledge') }}
  </VButton>
</template>

<style scoped>
.write-notice {
  margin: 0;
}
</style>
