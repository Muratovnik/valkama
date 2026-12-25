<script setup lang="ts">
/**
 * The foot of a question: what it can do (`RequestActions`), the asking before a change is
 * thrown away, and why the last write did not go through.
 *
 * A form answered row by row is long, so its foot stays in sight at the bottom edge of the
 * panel that scrolls it while any of the form is (`stuck`), with Send under the hand. What an
 * answer opened in it is read with the question, so the foot then stands at the question's end:
 * on a phone the choice of a day held at the edge covered the findings it is about. The
 * comment on a list under a comment stands first in its row (`note`); a question's block has
 * its comment in its head. Over it stands how many points are still undecided: the question
 * can be sent so, and the agent reads them as undecided, which is said before and not after.
 *
 * A question of a kind other than a choice is answered by its kind's own row (`RequestAnswerRow`)
 * in the place of the two answers. The answer that puts the question off opens over that row the choice
 * of a day or a card (`RequestLater`), where the press that opened it is, and the answer that
 * returns work the field for what to fix with the notes on lines (`RequestReturn`). An answer the server
 * refused with the open work it would cancel has that list over the row (`RequestCancelList`),
 * where its asking stands again, and focus goes to the list's first line as it goes to an error.
 *
 * Where the row's first answer takes work on, the mark that leaves its start to the person's word
 * (`RequestStartMark`) stands at the start of the buttons' line. Beside a proposal to put off or to
 * drop the work it would read as part of that answer, so there it is not offered: the goal's card
 * holds its start once it is taken on.
 */
import { computed, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import RequestActions from '@/features/input-requests/components/RequestActions.vue'
import RequestAnswerRow from '@/features/input-requests/components/RequestAnswerRow.vue'
import RequestCancelList from '@/features/input-requests/components/RequestCancelList.vue'
import RequestLater from '@/features/input-requests/components/RequestLater.vue'
import RequestNoteToggle from '@/features/input-requests/components/RequestNoteToggle.vue'
import RequestProgress from '@/features/input-requests/components/RequestProgress.vue'
import RequestReturn from '@/features/input-requests/components/RequestReturn.vue'
import RequestStartMark from '@/features/input-requests/components/RequestStartMark.vue'
import type { AnswerProgress } from '@/features/input-requests/composables/useRequestWrites.ts'
import type { KindAnswer } from '@/features/input-requests/utils/questionRecord.ts'

import type { CancelList } from '@/shared/api/inputRequestAction.ts'
import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'
import { failureSentence } from '@/shared/lib/failureWords.ts'
import type { FailureWords } from '@/shared/lib/failureWords.ts'
import { moveFocus } from '@/shared/lib/moveFocus.ts'
import ConfirmStrip from '@/shared/ui/ConfirmStrip.vue'
import FailureAnswer from '@/shared/ui/FailureAnswer.vue'
import VButton from '@/shared/ui/VButton.vue'

const props = withDefaults(
  defineProps<{
    /** Throwing away a change was asked, and the next word decides. */
    askingCancel: boolean
    busy: boolean
    changing: boolean
    declining: boolean
    disabled: boolean
    dismissable: boolean
    /** Why the last write did not go through; empty while nothing failed. */
    error: FailureWords
    progress: AnswerProgress | undefined
    refreshable: boolean
    /** The form is long enough to keep this in sight while it scrolls. */
    stuck: boolean
    /** Points of a review shown with no decision. */
    undecided: number
    waiting: boolean
    /** A kind's own answers, in place of the two; none for a choice. */
    answers?: readonly KindAnswer[]
    /** The answer whose step of asking stands, by its place among them. */
    asking?: number | null
    /** What the strip asks once a change is cancelled, where the change is not to an answer. */
    cancelMessage?: string
    /** Somebody waits on the answer, so it can be refused. */
    declinable?: boolean
    /** What the strip's way on says, where it discards something other than an answer. */
    discardWord?: string
    /** The field the answer that returns work opens: its id, whether it is open, its words. */
    fix?: { controls: string; entry: InputRequestEntry; open: boolean; value: string } | null
    /**
     * The choice the answer that puts off opens: its id, its question, whether it is open, and the
     * day or card it holds.
     */
    later?: { controls: string; entry: InputRequestEntry; open: boolean; value: string } | null
    /** What the last answer would cancel, as the server's refusal listed it to be confirmed. */
    listed?: CancelList | null
    /** The comment on the list can be opened from here, how it stands, and what it is on. */
    note?: { disabled: boolean; open: boolean; title: string; written: boolean } | null
    /** What Send says, where it sends something other than an answer. */
    sendWord?: string
  }>(),
  {
    answers: () => [],
    asking: null,
    cancelMessage: undefined,
    declinable: true,
    discardWord: undefined,
    fix: null,
    later: null,
    listed: null,
    note: null,
    sendWord: undefined,
  },
)
const emit = defineEmits<{
  'answer': [index: number, confirmed: boolean]
  'day': [day: string]
  'discard': []
  'dismiss': []
  'fix': [words: string]
  'keep': []
  'note': []
  'onward': []
  'refresh': []
  'send-part': []
  'start': [onWord: boolean]
  'way-out': []
}>()
const { t } = useI18n()
/** Why the answer that puts off cannot be sent now, which its choice of a day says too. */
const laterBlocked = computed(() => props.answers.find((answer) => answer.later)?.blocked)
/** The start of the work the row's first answer takes on. */
const start = computed(() => props.answers[0]?.start)
/** It stays as it is while an answer is out, or one asks whether to go on with what it says. */
const startHeld = computed(() => props.disabled || props.busy || props.asking !== null)
/** Where that reason stands, under the answers or under the open choice, which they name. */
const blockedId = useId()
/** It waits for one of its kind's answers rather than for its form. */
const byAnswers = computed(() => props.waiting && props.answers.length > 0)
const checkBusy = computed(() => props.busy || undefined)
const sending = computed(
  () =>
    (props.progress === 'writing' || props.progress === 'postponing') &&
    !props.askingCancel &&
    (props.waiting || props.changing),
)
const sendingLater = computed(
  () => sending.value && props.progress === 'postponing' && Boolean(props.later?.open),
)
/** The part an answer opened, whichever of the two it is. */
const part = computed(
  () =>
    props.later ?? (props.fix && { open: props.fix.open, stays: props.fix.value.trim() !== '' }),
)
const sendingFix = computed(() => sending.value && Boolean(props.fix?.open))
const sendingAnswer = computed(() => sending.value && !sendingLater.value && !sendingFix.value)
/** It keeps to the panel's edge: nothing is open in it that would stand over the question. */
const held = computed(() => props.stuck && !props.listed && !part.value?.open)
/** Which edge of the scrolling panel it keeps to, for what moves focus clear of it. */
const edge = computed(() => (held.value ? 'end' : undefined))
const actions = ref<InstanceType<typeof RequestActions | typeof RequestAnswerRow> | null>(null)
const errorLine = ref<HTMLElement | null>(null)
const day = ref<InstanceType<typeof RequestLater> | null>(null)
const fixing = ref<InstanceType<typeof RequestReturn> | null>(null)
const list = ref<InstanceType<typeof RequestCancelList> | null>(null)

defineExpose({
  focusPart: () => (day.value ?? fixing.value)?.takeFocus(),
  focusError: () => (list.value ? list.value.takeFocus() : moveFocus(errorLine.value)),
  focusWayOut: () => actions.value?.focusWayOut(),
})
</script>

<template>
  <footer
    class="request-foot"
    :class="{ 'is-stuck': held }"
    :data-stuck-edge="edge"
  >
    <p
      v-if="undecided"
      class="request-undecided"
    >
      {{ t('requests.review.undecidedNote', { n: undecided }) }}
    </p>
    <ConfirmStrip
      v-if="askingCancel"
      class="request-confirm"
      tone="danger"
      :cancel-label="t('requests.keepChanging')"
      :confirm-label="discardWord ?? t('requests.discardChange')"
      :message="cancelMessage ?? t('requests.cancelAsked')"
      @cancel="emit('keep')"
      @confirm="emit('discard')"
    />
    <RequestLater
      v-if="later?.open"
      ref="day"
      class="request-later-place"
      :busy="busy"
      :disabled="disabled"
      :blocked="laterBlocked"
      :blocked-id="blockedId"
      :entry="later.entry"
      :panel-id="later.controls"
      :sending="sendingLater"
      :value="later.value"
      @put-off="emit('send-part')"
      @update:value="emit('day', $event)"
    />
    <RequestReturn
      v-if="fix"
      ref="fixing"
      class="request-later-place"
      :busy="busy"
      :disabled="disabled"
      :entry="fix.entry"
      :open="fix.open"
      :panel-id="fix.controls"
      :sending="sendingFix"
      :value="fix.value"
      @send="emit('send-part')"
      @update:value="emit('fix', $event)"
    />
    <RequestCancelList
      v-if="listed"
      ref="list"
      :list="listed"
    />
    <RequestAnswerRow
      v-if="byAnswers"
      ref="actions"
      :answers="answers"
      :asking="asking"
      :blocked-id="blockedId"
      :busy="busy"
      :disabled="disabled"
      :part="part"
      :listed="listed"
      :sending="sendingAnswer"
      @answer="(index, confirmed) => emit('answer', index, confirmed)"
      @way-out="emit('way-out')"
    >
      <RequestStartMark
        v-if="start"
        :model-value="start.onWord"
        :disabled="startHeld"
        @update:model-value="emit('start', $event)"
      />
      <VButton
        v-if="refreshable"
        :aria-disabled="checkBusy"
        @click="emit('refresh')"
        >{{ t('requests.checkStatus') }}</VButton
      >
    </RequestAnswerRow>
    <RequestActions
      v-else
      v-show="!askingCancel"
      ref="actions"
      :busy="busy"
      :changing="changing"
      :declinable="declinable"
      :declining="declining"
      :disabled="disabled"
      :dismissable="dismissable"
      :sending="sendingAnswer"
      :refreshable="refreshable"
      :send-word="sendWord"
      :waiting="waiting"
      @dismiss="emit('dismiss')"
      @onward="emit('onward')"
      @refresh="emit('refresh')"
      @way-out="emit('way-out')"
    >
      <RequestNoteToggle
        v-if="note"
        :disabled="note.disabled"
        :open="note.open"
        :title="note.title"
        :written="note.written"
        reach
        @press="emit('note')"
      />
    </RequestActions>
    <RequestProgress
      v-if="!sending"
      :progress="progress"
    />
    <p
      v-if="error"
      ref="errorLine"
      class="request-error focus-landing"
      role="alert"
      tabindex="-1"
    >
      {{ failureSentence(error) }}
    </p>
    <FailureAnswer
      class="request-answer"
      :failure="error"
    />
  </footer>
</template>

<style scoped>
/* What `RequestActions` asks lies against this, and takes no room in it unless a note is open. */
.request-foot {
  position: relative;
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-3);
  align-items: center;
  min-width: 0;
  container-type: inline-size;
}

/* At the panel's lower edge while the form above it scrolls, on the question's own ground, so
   that what passes under it is covered and not read through. Its padding is the gap the card
   keeps between its rows, carried with it. */
.request-foot.is-stuck {
  position: sticky;
  inset-block-end: var(--size-stuck-bottom, 0);
  z-index: 1;
  padding-block: var(--space-2) var(--space-3);
  margin-block-end: calc(-1 * var(--space-3));
  background: var(--color-surface-sheet);

  /* A forced palette clears that ground, and with it the edge of what stays put. */
  @media (forced-colors: active) {
    outline: 1px solid CanvasText;
  }
}

.request-undecided {
  flex: 1 1 100%;
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.request-confirm,
.request-later-place {
  flex: 1 1 100%;
}

.request-answer {
  flex: 1 1 100%;
  min-width: 0;
}

.request-error {
  flex: 1 1 100%;
  min-width: 0;
  margin: 0;
  color: var(--color-danger);
  font: var(--font-detail);
}
</style>
