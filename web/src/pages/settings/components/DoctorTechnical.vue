<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'

import type { DoctorCheck } from '@/shared/api/doctorApi.ts'
import VDisclosure from '@/shared/ui/VDisclosure.vue'
defineProps<{ check: DoctorCheck }>()
const { t } = useI18n()
const opened = ref(false)
</script>
<template>
  <VDisclosure
    v-model:open="opened"
    class="health-technical"
    reach
  >
    <template #summary>{{ t('health.technical') }}</template>
    <dl
      v-if="opened"
      class="health-technical-list"
    >
      <div class="health-technical-row">
        <dt class="health-technical-term">{{ t('health.technicalCode') }}</dt>
        <dd class="health-technical-value">{{ check.presentation.code }}</dd>
      </div>
      <div class="health-technical-row">
        <dt class="health-technical-term">{{ t('health.technicalDetail') }}</dt>
        <dd class="health-technical-value">{{ check.detail }}</dd>
      </div>
      <div
        v-if="check.fix"
        class="health-technical-row"
      >
        <dt class="health-technical-term">{{ t('health.technicalFix') }}</dt>
        <dd class="health-technical-value">{{ check.fix }}</dd>
      </div>
    </dl>
  </VDisclosure>
</template>
<style scoped>
.health-technical {
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.health-technical-list {
  display: grid;
  gap: var(--space-3);
  padding: var(--space-3);
  margin: 0;
  background: var(--color-surface-recess);
  border-radius: var(--radius-control);
}

.health-technical-row {
  min-width: 0;
}

.health-technical-term {
  color: var(--color-text-muted);
}

.health-technical-value {
  min-width: 0;
  margin: 0;
  overflow-wrap: anywhere;
}
</style>
