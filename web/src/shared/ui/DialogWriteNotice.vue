<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import VButton from '@/shared/ui/VButton.vue'

defineProps<{ writing: boolean }>()
const emit = defineEmits<{ acknowledge: [] }>()
const { t } = useI18n()
</script>

<template>
  <div
    v-if="writing"
    role="status"
  >
    {{ t('dialogWrite.waiting') }}
  </div>
  <div v-else>
    <p
      class="write-notice"
      role="alert"
    >
      {{ t('dialogWrite.unconfirmed') }}
    </p>
    <VButton
      type="button"
      @click="emit('acknowledge')"
    >
      {{ t('dialogWrite.acknowledge') }}
    </VButton>
  </div>
</template>

<style scoped>
.write-notice {
  margin: 0 0 var(--space-3);
}
</style>
