<script setup lang="ts">
/**
 * A list under a comment once it is not a form: sent, or frozen by its closed task.
 *
 * Each sent row stays, with a mark where its box stood, so the words stand where they stood while
 * it was a form; the word on a ticked row is left to a reader, and the mark is what a forced
 * palette keeps. One line says how many were ticked and when, with the way to change them at
 * the end of that line. Frozen, the line says how to tick again instead, and what was ticked
 * and not sent stays in sight under it (`RequestUnsent`).
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import RequestSavedOptions from '@/features/input-requests/components/RequestSavedOptions.vue'
import RequestUnsent from '@/features/input-requests/components/RequestUnsent.vue'

import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'
import { useSessionNames } from '@/shared/lib/sessionNames.ts'
import { unbroken } from '@/shared/lib/unbroken.ts'
import { useMoment } from '@/shared/lib/useMoment.ts'
import RichText from '@/shared/ui/RichText.vue'
import VButton from '@/shared/ui/VButton.vue'
const props = defineProps<{
  busy: boolean
  /** Its task is closed, so nothing ticked would reach anyone. */
  frozen: boolean
  labelId: string
  /** Its answer can be changed from here. */
  offered: boolean
  /** The id of the line that says how it stands, which describes the list. */
  outcomeId: string
  request: InputRequestEntry['request']
  /** What was still being written when its task closed. */
  unsent: string
  /** What was ticked and not sent when its task closed, a line per field. */
  unsentChosen: readonly string[]
}>()
const emit = defineEmits<{ amend: [] }>()
const { t } = useI18n()
const { holderName } = useSessionNames()
const moment = useMoment()

const field = computed(() => props.request.fields[0])
const options = computed(() => field.value?.options ?? [])
const sent = computed(() => {
  const value = field.value ? props.request.answers?.[field.value.id] : undefined
  return Array.isArray(value) ? value : []
})
const answered = computed(() => props.request.status === 'answered')
const note = computed(() => props.request.note ?? '')
/** The frozen words stand on a line of their own under what was ticked. */
const frozenBelow = computed(() => props.frozen && answered.value)

/** How many were ticked and when, or how the list ended where it was not answered. */
const outcome = computed(() => {
  const { answered_by: by, by_person: person, resolved_at: at, status } = props.request
  if (!answered.value) return props.frozen ? t('requests.list.frozen') : t(`requests.${status}`)
  const counted = { n: sent.value.length, total: options.value.length }
  const said = person
    ? t('requests.list.youTicked', counted)
    : [t('requests.list.ticked', counted), by ? holderName(by) : ''].filter(Boolean).join(' · ')
  return [said, at ? unbroken(moment(at)) : ''].filter(Boolean).join(' · ')
})
</script>

<template>
  <p
    :id="labelId"
    class="comment-list-label"
  >
    {{ field?.label }}
  </p>
  <RequestSavedOptions
    :options="options"
    :label-id="labelId"
    :value="sent"
    dense
  />
  <blockquote
    v-if="note"
    class="comment-list-note"
    :aria-label="t('requests.list.note')"
  >
    <span class="comment-list-note-label">{{ t('requests.list.note') }}</span>
    <RichText :source="note" />
  </blockquote>
  <div class="comment-list-outcome">
    <p
      :id="outcomeId"
      class="comment-list-state request-state"
      role="status"
    >
      {{ outcome }}
    </p>
    <VButton
      v-if="offered"
      class="comment-list-change"
      variant="ghost"
      :disabled="busy"
      @click="emit('amend')"
      >{{ t('requests.list.change') }}</VButton
    >
  </div>
  <p
    v-if="frozenBelow"
    class="comment-list-state"
  >
    {{ t('requests.list.frozen') }}
  </p>
  <RequestUnsent
    :unsent="unsent"
    :unsent-chosen="unsentChosen"
  />
</template>

<style scoped>
/* A field's caption, as a question's field has one. */
.comment-list-label {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-name);
}

.comment-list-note {
  display: grid;
  gap: var(--space-half);
  min-width: 0;
  margin: 0;
  font: var(--font-reading);
}

.comment-list-note-label {
  color: var(--color-text-muted);
  font: var(--font-name);
}

/* The line and the way to change it at the row's end, under it where the row has no room. */
.comment-list-outcome {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  justify-content: space-between;
  align-items: center;
  min-width: 0;
}

.comment-list-state {
  min-width: 0;
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}

.comment-list-change {
  margin-inline-start: auto;
}
</style>
