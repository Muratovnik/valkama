<script setup lang="ts">
/**
 * A question asked in place that waits for a reason (`ConfirmStrip` under a reason field): a
 * cancel's, or a move out of a goal's. The caret starts in the field, there to be typed in;
 * Escape there, or the way back, answers no.
 *
 * The way on sends nothing without a reason: it says `missing` under the field and puts the
 * caret back in it, and the words go once one is typed. Under the strip, past what the slot
 * holds, they stood 190px below the empty field. Where what stands in the slot
 * already says why (`said`), the field may stay empty. What the host's write said when
 * it failed stands under the strip, by the press it answers (`failure`); the host keeps the
 * reason as it was. Words left unsent stand in the field when the same is asked again
 * (`keptReason`).
 */
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef } from 'vue'

import { failureSentence } from '@/shared/lib/failureWords.ts'
import type { FailureWords } from '@/shared/lib/failureWords.ts'
import { keepReason, keptReason } from '@/shared/lib/keptReason.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import { overLimit, TEXT_LIMITS } from '@/shared/lib/textLimit.ts'
import ConfirmStrip from '@/shared/ui/ConfirmStrip.vue'
import FailureAnswer from '@/shared/ui/FailureAnswer.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'

const props = withDefaults(
  defineProps<{
    /** What the reason is asked about: the work and the move, for words left unsent. */
    about: string
    cancelLabel: string
    confirmLabel: string
    /** The field's label. */
    label: string
    message: string
    /** What the field says while the way on was pressed with no reason. */
    missing: string
    busy?: boolean
    /** Why the host's write did not go through; empty while nothing failed. */
    failure?: FailureWords
    /** The slot holds a reason of its own, so the field may stay empty. */
    said?: boolean
    tone?: 'danger' | 'primary'
  }>(),
  { busy: false, failure: '', said: false, tone: 'primary' },
)
const emit = defineEmits<{ cancel: []; confirm: [reason: string] }>()

const reason = defineModel<string>({ default: '' })
/** A missing reason is said once the press asked for it, and only while it is still missing. */
const asked = ref(false)
const lacking = computed(() => !props.said && !reason.value.trim())
const missed = computed(() => (asked.value && lacking.value ? props.missing : ''))
const field = useTemplateRef<{ control: () => HTMLInputElement | null }>('field')

/** The reason is on its way: the strip that goes now takes it along, sent. */
let sent = false
onMounted(() => {
  reason.value ||= keptReason(props.about)
  takeFocus()
})
onBeforeUnmount(() => keepReason(props.about, sent ? '' : reason.value))

/** No is an answer to a refused write too, whose reason was not sent after all. */
function keep() {
  sent = false
  emit('cancel')
}

const takeFocus = () => placeFocus(field.value?.control())

function confirm() {
  if (props.busy) return
  if (lacking.value || overLimit(reason.value, TEXT_LIMITS.reason)) {
    asked.value = true
    takeFocus()
    return
  }
  sent = true
  emit('confirm', reason.value.trim())
}

defineExpose({ takeFocus })
</script>

<template>
  <div class="reason-strip">
    <VTextInput
      ref="field"
      v-model="reason"
      :label="label"
      :rows="2"
      :maxlength="TEXT_LIMITS.reason"
      :disabled="busy"
      :error="missed"
      @keydown.esc.stop.prevent="keep"
    />
    <slot />
    <ConfirmStrip
      :tone="tone"
      :message="message"
      :confirm-label="confirmLabel"
      :cancel-label="cancelLabel"
      @confirm="confirm"
      @cancel="keep"
    />
    <p
      v-if="failure && !missed"
      class="reason-strip-error"
      role="alert"
    >
      {{ failureSentence(failure) }}
    </p>
    <FailureAnswer
      v-if="failure && !missed"
      :failure="failure"
    />
  </div>
</template>

<style scoped>
.reason-strip {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
}

.reason-strip-error {
  margin: 0;
  color: var(--color-danger);
  font: var(--font-detail);
}
</style>
