<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { DoctorCheck } from '@/shared/api/doctorApi.ts'
import { useCopyNote } from '@/shared/lib/copyNote.ts'
import VButton from '@/shared/ui/VButton.vue'
const props = defineProps<{ check: DoctorCheck }>()
const { t } = useI18n()
const { copy, note } = useCopyNote()
const command = computed(() => {
  const { code, parameters } = props.check.presentation
  if (code !== 'skill-outdated' && code !== 'skill-missing') return ''
  const client = parameters.client
  return client === 'claude' || client === 'codex' ? `valkama skill install --client ${client}` : ''
})
</script>
<template>
  <div
    v-if="command"
    class="doctor-command"
  >
    <code class="doctor-command-text">{{ command }}</code>
    <VButton
      size="compact"
      variant="text"
      @click="copy(command, t('doctorView.copied'), t('doctorView.copyFailed'))"
      >{{ t('doctorView.copyCommand') }}</VButton
    >
    <span role="status">{{ note }}</span>
  </div>
</template>
<style scoped>
.doctor-command {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
  min-width: 0;
}

.doctor-command-text {
  overflow-wrap: anywhere;
}
</style>
