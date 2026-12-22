<script setup lang="ts">
/**
 * The icon that copies a text: it says what it copies in its hint, and what came of the
 * copy in its icon, its hint and a status a screen reader hears. The words are its host's.
 */
import { computed, onBeforeUnmount, watch } from 'vue'

import { useCopyNote } from '@/shared/lib/copyNote.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = withDefaults(
  defineProps<{
    copied: string
    label: string
    refused: string
    /** What is copied, whole. A reader hears it unless `detail` says it in other words. */
    text: string
    /** A line under the label in the hint. */
    detail?: string
    size?: 'compact' | 'inline'
  }>(),
  { size: 'inline' },
)
const { clear, copy, failed, note } = useCopyNote()
const icon = computed(() => {
  if (!note.value) return 'copy'
  return failed.value ? 'alert' : 'check'
})
watch([() => props.text, () => props.label], clear)
onBeforeUnmount(clear)
</script>

<template>
  <VButton
    v-tooltip.name="{ text: note || label, note: detail }"
    variant="ghost"
    :size="size"
    :aria-label="label"
    :aria-description="detail || text"
    icon
    @keydown.enter.stop
    @keydown.space.stop
    @click.stop="copy(text, copied, refused)"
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
