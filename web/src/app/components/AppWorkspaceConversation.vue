<script setup lang="ts">
import { useTranscriptLinks } from '@/app/composables/useTranscriptLinks.ts'
import type { TranscriptLink } from '@/app/composables/useTranscriptLinks.ts'

import TranscriptPanel from '@/features/session-open/TranscriptPanel.vue'

import type { TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'

const props = defineProps<{ active: boolean; target: TranscriptTarget; openings?: number }>()
const emit = defineEmits<{ close: []; link: [link: TranscriptLink] }>()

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
    @close="emit('close')"
  />
</template>
