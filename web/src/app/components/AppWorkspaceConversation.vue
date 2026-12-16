<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import { useTranscriptLinks } from '@/app/composables/useTranscriptLinks.ts'
import type { TranscriptLink } from '@/app/composables/useTranscriptLinks.ts'

import TranscriptPanel from '@/features/session-open/TranscriptPanel.vue'

import type { TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'
import { provideOverlayScope } from '@/shared/ui/overlayScope.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  active: boolean
  target: TranscriptTarget
  openings?: number
  returnToQuestions?: boolean
}>()
const emit = defineEmits<{ details: []; link: [link: TranscriptLink]; questions: [] }>()
const { t } = useI18n()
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
  >
    <template #reader-actions>
      <VButton
        v-if="returnToQuestions"
        v-tooltip.name="t('transcript.backToQuestions')"
        variant="ghost"
        size="compact"
        :aria-label="t('transcript.backToQuestions')"
        icon
        @click="emit('questions')"
      >
        <VIcon
          name="arrow-left"
          :size="16"
        />
      </VButton>
    </template>
    <template #actions>
      <VButton
        v-if="!target.agent_id"
        v-tooltip.name="t('transcript.details')"
        variant="ghost"
        size="compact"
        :aria-label="t('transcript.details')"
        icon
        @click="emit('details')"
      >
        <VIcon
          name="info"
          :size="16"
        />
      </VButton>
    </template>
  </TranscriptPanel>
</template>
