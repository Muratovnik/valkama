<script setup lang="ts">
/** A confirmed id is copied in full. An old label can supply only the part on screen. */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import CopyButton from '@/shared/ui/CopyButton.vue'

const props = withDefaults(
  defineProps<{
    session: string
    detail?: string
    size?: 'compact' | 'inline'
    visibleOnly?: boolean
  }>(),
  { size: 'inline' },
)
const { t } = useI18n()
const label = computed(() => t(props.visibleOnly ? 'transcript.copyVisible' : 'transcript.copy'))
const success = computed(() =>
  t(props.visibleOnly ? 'transcript.copiedVisible' : 'transcript.copied'),
)
</script>

<template>
  <CopyButton
    class="session-copy"
    :size="size"
    :text="session"
    :label="label"
    :detail="detail"
    :copied="success"
    :refused="t('transcript.copyFailed')"
  />
</template>

<style scoped>
.session-copy {
  flex: 0 0 auto;
  vertical-align: middle;
}
</style>
