<script setup lang="ts">
/** Copies a session's whole id. */
import { useI18n } from 'vue-i18n'

import CopyButton from '@/shared/ui/CopyButton.vue'

withDefaults(
  defineProps<{
    session: string
    detail?: string
    size?: 'compact' | 'inline'
  }>(),
  { size: 'inline' },
)
const { t } = useI18n()
</script>

<template>
  <CopyButton
    class="session-copy"
    :size="size"
    :text="session"
    :label="t('transcript.copy')"
    :detail="detail"
    :copied="t('transcript.copied')"
    :refused="t('transcript.copyFailed')"
  />
</template>

<style scoped>
.session-copy {
  flex: 0 0 auto;
  vertical-align: middle;
}
</style>
