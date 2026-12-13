<script setup lang="ts">
/** A confirmed id is copied in full. An old label can supply only the part on screen. */
import { computed, onBeforeUnmount, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useCopyNote } from '@/shared/lib/copyNote.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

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
const { clear, copy, failed, note } = useCopyNote()
const label = computed(() => t(props.visibleOnly ? 'transcript.copyVisible' : 'transcript.copy'))
const success = computed(() =>
  t(props.visibleOnly ? 'transcript.copiedVisible' : 'transcript.copied'),
)
const icon = computed(() => {
  if (!note.value) return 'copy'
  return failed.value ? 'alert' : 'check'
})
watch([() => props.session, () => props.visibleOnly], clear)
onBeforeUnmount(clear)
</script>

<template>
  <VButton
    v-tooltip.name="{ text: note || label, note: detail }"
    class="session-copy"
    variant="ghost"
    :size="size"
    :aria-label="label"
    :aria-description="detail || session"
    icon
    @keydown.enter.stop
    @keydown.space.stop
    @click.stop="copy(session, success, t('transcript.copyFailed'))"
  >
    <VIcon
      :name="icon"
      :size="16"
    />
    <span
      role="status"
      class="visually-hidden"
      >{{ note }}</span
    >
  </VButton>
</template>

<style scoped>
.session-copy {
  flex: 0 0 auto;
  vertical-align: middle;
}
</style>
