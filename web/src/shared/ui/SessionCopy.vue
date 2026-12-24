<script setup lang="ts">
/** Copies the whole id of a session, or of an agent it started, which has an id of its own. */
import { useI18n } from 'vue-i18n'

import CopyButton from '@/shared/ui/CopyButton.vue'

withDefaults(
  defineProps<{
    session: string
    agent?: string | null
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
    :text="agent || session"
    :label="t(agent ? 'transcript.copyAgent' : 'transcript.copy')"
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
