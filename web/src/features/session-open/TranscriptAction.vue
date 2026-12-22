<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { useTranscriptOpening } from '@/shared/lib/sessionReading.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  session: string
  agent?: string | null
  client?: string | null
  label?: string
  sessionTitle?: string
  shortId?: string
}>()
const { t } = useI18n()
const { open, available } = useTranscriptOpening()
const canRead = computed(() => available(props.session, props.client))
const words = computed(() =>
  t('transcript.readFor', { name: props.label || props.agent || props.session }),
)
const hiddenId = computed(() => {
  const identity = props.agent || props.session
  return identity === props.shortId ? undefined : identity
})
const readHint = computed(() => ({
  text: t('transcript.read'),
  note: hiddenId.value,
  words: props.shortId,
}))
function show() {
  if (canRead.value)
    open?.({
      session_id: props.session,
      ...(props.sessionTitle ? { sessionTitle: props.sessionTitle } : {}),
      ...(props.client ? { client: props.client } : {}),
      ...(props.agent ? { agent_id: props.agent } : {}),
    })
}
</script>

<template>
  <VButton
    v-if="canRead && shortId"
    v-tooltip.detail="readHint"
    class="transcript-read"
    size="inline"
    variant="text"
    :flush="Boolean(sessionTitle)"
    :aria-label="words"
    @click="show"
  >
    <slot>
      <VIcon
        name="message-square"
        :size="16"
      />
      <span
        class="transcript-id"
        :class="{ 'is-name': sessionTitle }"
        >{{ shortId }}</span
      >
    </slot>
  </VButton>
  <VButton
    v-else-if="canRead"
    v-tooltip.name="words"
    size="inline"
    variant="ghost"
    :aria-label="words"
    icon
    @click="show"
  >
    <VIcon
      name="message-square"
      :size="16"
    />
  </VButton>
  <span
    v-else-if="shortId"
    v-tooltip.detail="hiddenId"
    >{{ shortId }}</span
  >
</template>

<style scoped>
/* The words may be a task's whole title, so the button gives way to its row and they wrap in it:
   a button keeps one line and its full width, and a long title ran out of its window. */
.transcript-read {
  flex-shrink: 1;
  min-width: 0;
  max-width: 100%;
}

.transcript-id {
  min-width: 0;
  color: var(--color-accent);
  font-family: var(--font-family-mono);
  text-align: start;
  overflow-wrap: anywhere;
  white-space: normal;

  /* A name is words; only an identifier is set as code. */
  &.is-name {
    font-family: inherit;
  }
}
</style>
