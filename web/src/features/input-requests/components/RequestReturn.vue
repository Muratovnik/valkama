<script setup lang="ts">
/**
 * What the answer that returns work opens in place: the field for what to fix, the notes on lines
 * that go with it, and the press that returns the work.
 *
 * A return needs a reason: the press is unavailable until something is written or a note on a line
 * stands under the field, since either says what to fix. The words are part of what the form
 * holds, so they stay while the question is open, and are said as unsent if it closes some other
 * way. Every note shown goes with the return, and one that should not is taken off here first:
 * a mark that sent them only once it was pressed let a return go without them.
 *
 * Closed, it says that notes on lines wait and that only a return carries them, so that accepting
 * does not leave them behind unsaid (`data-line-notes`).
 */
import { computed, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import RequestButtons from '@/features/input-requests/components/RequestButtons.vue'
import RequestNote from '@/features/input-requests/components/RequestNote.vue'

import ReviewNoteBundle from '@/entities/work-item/components/ReviewNoteBundle.vue'
import { noteKey, notesFit, notesFor, removeNote } from '@/entities/work-item/utils/reviewNotes.ts'

import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'
import { planningSpaceEntity } from '@/shared/api/platformPlanningRefs.ts'
import { TEXT_LIMITS } from '@/shared/lib/textLimit.ts'
import VButton from '@/shared/ui/VButton.vue'

const props = defineProps<{
  /** The write it started is out: the press keeps focus and takes no second press. */
  busy: boolean
  /** Nothing here can be written now. */
  disabled: boolean
  entry: InputRequestEntry
  open: boolean
  /** The id the answer that opened it names as what it controls. */
  panelId: string
  sending: boolean
  /** What to fix, as the form holds it. */
  value: string
}>()
const emit = defineEmits<{ 'send': []; 'update:value': [words: string] }>()
const { t } = useI18n()
const reasonId = useId()
const field = ref<InstanceType<typeof RequestNote> | null>(null)
const key = computed(() =>
  noteKey(
    planningSpaceEntity(props.entry.target.space_ref).resource_id,
    props.entry.request.work_item_id,
  ),
)
const notes = computed(() => notesFor(key.value))
/** Every reason the return can wait for, whose room the one shown holds. */
const reasons = computed(() => ({
  empty: t('requests.record.toFixFirst'),
  long: t('reviewLines.full'),
}))
const reason = computed(() => {
  if (!props.value.trim() && !notes.value.length) return reasons.value.empty
  return notesFit(props.value, notes.value) ? '' : reasons.value.long
})
const fieldDisabled = computed(() => props.disabled || props.busy)
const pressDisabled = computed(() => props.disabled || reason.value !== '')
const busyMark = computed(() => props.busy || undefined)
const reasonRef = computed(() => (reason.value ? reasonId : undefined))
function send() {
  if (!props.busy && !pressDisabled.value) emit('send')
}
defineExpose({ takeFocus: () => field.value?.takeFocus() })
</script>

<template>
  <div
    v-if="open"
    :id="panelId"
    class="request-return"
    role="group"
    :aria-label="t('requests.record.toFix')"
    data-request-return
  >
    <RequestNote
      ref="field"
      :label="t('requests.record.toFix')"
      :placeholder="t('requests.record.toFixHint')"
      :rows="3"
      :maxlength="TEXT_LIMITS.comment"
      :model-value="value"
      :disabled="fieldDisabled"
      @submit="send"
      @update:model-value="emit('update:value', $event)"
    />
    <section
      v-if="notes.length"
      class="request-return-notes"
    >
      <p class="request-return-line">{{ t('reviewLines.drafts', { n: notes.length }) }}</p>
      <ReviewNoteBundle
        :rows="notes"
        :target="entry.target"
        :draft="!fieldDisabled"
        @remove="removeNote(key, $event)"
      />
    </section>
    <div class="request-return-press">
      <RequestButtons :sending="sending">
        <VButton
          variant="primary"
          :aria-describedby="reasonRef"
          :aria-disabled="busyMark"
          :disabled="pressDisabled"
          @click="send"
          >{{ t('requests.record.sendBack') }}</VButton
        >
      </RequestButtons>
      <div class="held-room">
        <p
          v-if="reason"
          :id="reasonId"
          class="request-return-line"
        >
          {{ reason }}
        </p>
        <p
          v-for="words in reasons"
          :key="words"
          class="held-room-unseen request-return-line"
          aria-hidden="true"
        >
          {{ words }}
        </p>
      </div>
    </div>
  </div>
  <p
    v-else-if="notes.length"
    class="request-return-line"
    data-line-notes
  >
    {{ t('reviewLines.waiting', { n: notes.length }) }}
  </p>
</template>

<style scoped src="@/shared/ui/heldRoom.css"></style>

<style scoped>
.request-return,
.request-return-notes {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-2);
  min-width: 0;
}

.request-return-press {
  display: grid;
  gap: var(--space-1);
  justify-items: start;
  min-width: 0;
}

.request-return-line {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}
</style>
