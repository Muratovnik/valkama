<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import DialogFrame from '@/shared/ui/DialogFrame.vue'
import VButton from '@/shared/ui/VButton.vue'

defineProps<{ disabled?: boolean; refused?: string }>()
const emit = defineEmits<{ apply: []; cancel: [] }>()
const open = defineModel<boolean>('open', { required: true })
const { t } = useI18n()
</script>
<template>
  <DialogFrame
    variant="drawer"
    :as-form="false"
    :error="refused"
    :open="open"
    :title="t('workItem.filter.conditions')"
    :close-label="t('workItem.filter.dismiss')"
    @close="open = false"
  >
    <section
      class="filter-drawer"
      :aria-label="t('workItem.filter.conditions')"
    >
      <slot />
    </section>
    <template #footer>
      <VButton
        variant="ghost"
        @click="emit('cancel')"
        >{{ t('workItem.filter.cancel') }}</VButton
      >
      <VButton
        variant="primary"
        :disabled="disabled"
        @click="emit('apply')"
        >{{ t('workItem.filter.apply') }}</VButton
      >
    </template>
  </DialogFrame>
</template>
<style scoped>
.filter-drawer {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-3);
}
</style>
