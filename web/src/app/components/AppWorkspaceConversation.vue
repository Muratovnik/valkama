<script setup lang="ts">
import { useTranscriptLinks } from '@/app/composables/useTranscriptLinks.ts'
import type { TranscriptLink } from '@/app/composables/useTranscriptLinks.ts'

import TranscriptPanel from '@/features/session-open/TranscriptPanel.vue'

import type { TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'
import { provideOverlayScope } from '@/shared/ui/overlayScope.ts'

const props = defineProps<{ active: boolean; target: TranscriptTarget; openings?: number }>()
const emit = defineEmits<{ link: [link: TranscriptLink] }>()

// Both visible panes keep their session choices, even when the other pane has focus.
provideOverlayScope(() => !props.active)

useTranscriptLinks(
  props.target,
  (link) => {
    if (props.active) emit('link', link)
  },
  () => props.active,
  () => props.openings ?? 0,
)
</script>

<template>
  <TranscriptPanel
    :target="target"
    :active="active"
    inline
  />
</template>
