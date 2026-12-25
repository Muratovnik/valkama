<script setup lang="ts">
/** The command a finding is put right by, on a line of its own with the button that copies it. */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { doctorCommand } from '@/pages/settings/utils/doctorCommands.ts'

import type { DoctorCheck } from '@/shared/api/doctorApi.ts'
import CopyButton from '@/shared/ui/CopyButton.vue'

const props = defineProps<{ check: DoctorCheck }>()
const { t } = useI18n()
const command = computed(() => doctorCommand(props.check))
/** A line breaks between the command's words only: at a hyphen it left «--» without its option. */
const words = computed(() =>
  command.value.split(' ').map((word, place) => ({ gap: place ? ' ' : '', word })),
)
</script>

<template>
  <div
    v-if="command"
    class="doctor-command"
  >
    <code class="doctor-command-text"
      ><template
        v-for="({ gap, word }, place) in words"
        :key="place"
        >{{ gap }}<span class="doctor-command-word">{{ word }}</span></template
      ></code
    >
    <CopyButton
      size="compact"
      :text="command"
      :label="t('doctorView.copyCommand')"
      :copied="t('doctorView.copied')"
      :refused="t('doctorView.copyFailed')"
    />
  </div>
</template>

<style scoped>
.doctor-command {
  display: grid;
  grid-template-columns: minmax(0, auto) auto;
  gap: var(--space-2);
  justify-content: start;
  align-items: center;
  min-width: 0;
}

.doctor-command-word {
  display: inline-block;
  max-width: 100%;
}

.doctor-command-text {
  padding: var(--space-2) var(--space-3);
  overflow-wrap: anywhere;
  background: var(--color-surface-muted);
  border-radius: var(--radius-control);
}
</style>
