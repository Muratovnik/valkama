<script setup lang="ts">
/**
 * A run of adjacent calls, or of links to other conversations, folded into one line. How many of
 * them failed stands on the line, so a failure is never behind the fold. The members stay in the
 * document while folded, for the browser's find and for the way to a loaded entry.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import TranscriptCall from '@/features/session-open/TranscriptCall.vue'
import TranscriptMessage from '@/features/session-open/TranscriptMessage.vue'
import type { RowGroup } from '@/features/session-open/transcriptRows.ts'
import { callOutcome, runPhrase } from '@/features/session-open/transcriptRun.ts'

import type { TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'
import { textPreview } from '@/shared/lib/textPreview.ts'
import SemanticState from '@/shared/ui/SemanticState.vue'
import VDisclosure from '@/shared/ui/VDisclosure.vue'

const props = defineProps<{ group: RowGroup; target: TranscriptTarget }>()
const emit = defineEmits<{ child: [target: TranscriptTarget, trigger: HTMLElement] }>()
const { t } = useI18n()
const calls = computed(() => props.group.kind === 'calls')
const phrase = computed(() => {
  const { members } = props.group
  return calls.value
    ? runPhrase(members, t)
    : t('transcript.links', { count: members.length }, members.length)
})
const names = computed(() =>
  calls.value
    ? ''
    : textPreview(props.group.members.map(({ entry }) => entry.name ?? '').join(' · '), 60),
)
const failed = computed(
  () => props.group.members.filter((row) => callOutcome(row) === 'error').length,
)
const failedWords = computed(() => t('transcript.run.failed', { count: failed.value }))
</script>

<template>
  <li
    class="transcript-run"
    tabindex="-1"
    :data-transcript-group="group.key"
  >
    <VDisclosure class="run">
      <template #summary>
        <span>{{ phrase }}</span>
        <span
          v-if="names"
          class="run-names"
          >{{ names }}</span
        >
        <SemanticState
          v-if="failed"
          dimension="transcript-result"
          variant="inline"
          state="error"
          :label="failedWords"
          quiet
        />
      </template>
      <ol class="run-members">
        <template
          v-for="row in group.members"
          :key="row.key"
        >
          <TranscriptCall
            v-if="calls"
            :row="row"
            :target="target"
          />
          <TranscriptMessage
            v-else
            :row="row"
            :target="target"
            @child="(target, trigger) => emit('child', target, trigger)"
          />
        </template>
      </ol>
    </VDisclosure>
  </li>
</template>

<style scoped>
.transcript-run {
  min-width: 0;
}

.run {
  --font-disclosure: var(--font-detail);
  --space-disclosure-gap: var(--space-1);

  grid-template-columns: minmax(0, 1fr);
  margin-inline-start: calc(-1 * var(--space-fill-inset));
}

.run-names {
  color: var(--color-text-muted);
}

/* The members' glyphs stand under the run's words, past its chevron. */
.run-members {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-1);
  padding: 0 0 0 calc(var(--space-fill-inset) + 16px + var(--space-1));
  margin: 0;
  list-style: none;
}
</style>
