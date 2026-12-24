<script setup lang="ts">
/** Copies the whole id of a session, or of an agent it started, which has an id of its own. */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import CopyButton from '@/shared/ui/CopyButton.vue'

const props = withDefaults(
  defineProps<{
    session: string
    agent?: string | null
    detail?: string
    size?: 'compact' | 'inline'
  }>(),
  { size: 'inline' },
)
const { t } = useI18n()
const label = computed(() => t(props.agent ? 'transcript.copyAgent' : 'transcript.copy'))
</script>

<template>
  <CopyButton
    class="session-copy"
    :size="size"
    :text="agent || session"
    :label="label"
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
