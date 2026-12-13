<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { useLoadingPresence } from '@/shared/ui/loadingPresence.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{ label: string; reading: boolean }>()
const { t } = useI18n()
const { shown, held } = useLoadingPresence(() => props.reading)
const icon = computed(() => (shown.value ? 'clock' : 'refresh'))
const name = computed(() => (shown.value ? t('platform.states.refreshing') : props.label))
</script>

<template>
  <VButton
    v-tooltip.name="name"
    size="compact"
    :aria-label="name"
    :aria-busy="reading"
    :disabled="held"
    icon
  >
    <VIcon
      :name="icon"
      :size="16"
    />
  </VButton>
</template>
