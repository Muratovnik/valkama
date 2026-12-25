<script setup lang="ts">
/**
 * What a question can do from its foot, and where.
 *
 * No press on a question nobody has put anything into writes, whatever came to stand under
 * the pointer. Don't answer alone could write at one press, so it first asks whether it is
 * meant. Its two answers take the two buttons in their places, each holding room for its
 * other word, so that nothing moves: the way back stands in the very box of the press, and
 * pressing again without moving only goes back. These two labels complete the
 * confirmation without an extra line above the pair.
 *
 * The same buttons stay under the keyboard for the same reason, so focus has nowhere to fall.
 *
 * While the form of a change is open, which an icon on the question's head opens, the same two
 * places hold Cancel and Save. Cancel is always there to press: whatever else is wrong, the way
 * out of the form is not.
 *
 * The two are one pair and wrap as one: on a row short of room they go to the next line
 * together, at its end. Wrapped one by one, Send stood alone under Don't answer once Check
 * status had joined the row, and Save under Cancel on a phone.
 *
 * What the host puts in the slot stands first in the row: the press of the comment on a list
 * under a comment, on the row's left end, as what comes before all of this. The read of its
 * status stands after it, at the row's start at every width. A question's block has no press
 * here: its comment is in its head, and the way to its task is the number in that head. On a
 * phone's row the read of the status is the line above the buttons, and the comment's press stands
 * on the buttons' line.
 *
 * In the list of everything waiting, a question that no longer waits stays until it is
 * removed, so it offers that, last, where the next step of a question stands.
 *
 * A list under a comment is not declined (`declinable` false): nobody waits on it, so it has
 * only its way on, in its own words (`sendWord`), until a change of it is open. The row is
 * the same row: with no asking there is no room for Don't answer in the way on, which stood 9px
 * wider than its words for it in English.
 *
 * A question of a kind other than a choice is answered by its own row (`RequestAnswerRow`).
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import RequestButtons from '@/features/input-requests/components/RequestButtons.vue'
import RequestHeldButton from '@/features/input-requests/components/RequestHeldButton.vue'

import VButton from '@/shared/ui/VButton.vue'

const props = withDefaults(
  defineProps<{
    busy: boolean
    /** The form of a change is open. */
    changing: boolean
    /** Whether declining was asked for, and the next word on it decides. */
    declining: boolean
    disabled: boolean
    /** It stopped waiting, in a list it can be taken out of. */
    dismissable: boolean
    refreshable: boolean
    sending: boolean
    waiting: boolean
    /** Somebody waits on the answer, so it can be refused. */
    declinable?: boolean
    /** What Send says, where it sends something other than an answer. */
    sendWord?: string
  }>(),
  {
    declinable: true,
    sendWord: undefined,
  },
)
const emit = defineEmits<{
  'dismiss': []
  'onward': []
  'refresh': []
  'way-out': []
}>()
const { t } = useI18n()
const root = ref<HTMLElement | null>(null)
/** Absent rather than false, because `aria-disabled="false"` is a claim and not a default. */
const busyMark = computed(() => props.busy || undefined)
const asksTwo = computed(() => props.waiting || props.changing)
/** The two buttons can switch to Back and the final refusal. */
const declines = computed(() => props.waiting && props.declinable)
const offersWayOut = computed(() => props.changing || props.declinable)
const wayOutDisabled = computed(() => !props.changing && props.disabled)
const wayOut = computed(() => {
  if (props.changing) {
    const word = t('requests.cancel')
    return { room: word, variant: 'ghost' as const, word }
  }
  const [word, room] = [t('requests.back'), t('requests.decline')]
  return props.declining
    ? { room, variant: 'secondary' as const, word }
    : { room: word, variant: 'ghost' as const, word: room }
})
const onward = computed(() => {
  if (props.changing) {
    const word = t('requests.saveChange')
    return { room: word, variant: 'primary' as const, word }
  }
  const [decline, send] = [t('requests.decline'), props.sendWord ?? t('requests.answer')]
  if (props.declining) return { room: send, variant: 'danger' as const, word: decline }
  // Room for the other word only where it can come: what declines nothing keeps none.
  return { room: declines.value ? decline : send, variant: 'primary' as const, word: send }
})

function focusWayOut() {
  root.value?.querySelector<HTMLElement>('.request-way-out')?.focus({ preventScroll: true })
}
function pressWayOut() {
  emit('way-out')
  focusWayOut()
}
defineExpose({ focusWayOut })
</script>

<template>
  <div
    ref="root"
    class="request-actions"
  >
    <slot />
    <!-- What comes before the two answers. -->
    <div
      v-if="refreshable"
      class="request-lead"
      :class="{ 'is-asking': declining }"
    >
      <VButton
        :aria-disabled="busyMark"
        @click="emit('refresh')"
        >{{ t('requests.checkStatus') }}</VButton
      >
    </div>
    <RequestButtons
      v-if="asksTwo"
      class="request-pair"
      :sending="sending"
    >
      <RequestHeldButton
        v-if="offersWayOut"
        class="request-way-out"
        :aria-disabled="busyMark"
        :disabled="wayOutDisabled"
        :room="wayOut.room"
        :variant="wayOut.variant"
        @click="pressWayOut"
        >{{ wayOut.word }}</RequestHeldButton
      >
      <RequestHeldButton
        class="request-onward"
        :aria-disabled="busyMark"
        :disabled="disabled"
        :room="onward.room"
        :variant="onward.variant"
        @click="emit('onward')"
        >{{ onward.word }}</RequestHeldButton
      >
    </RequestButtons>
    <VButton
      v-if="dismissable"
      variant="ghost"
      @click="emit('dismiss')"
      >{{ t('requests.dismiss') }}</VButton
    >
  </div>
</template>

<style scoped>
.request-actions {
  display: flex;
  flex: 1 1 100%;
  flex-wrap: wrap;
  gap: var(--space-2);
  justify-content: flex-end;
  align-items: center;

  /* The clearance a scroll to the row leaves, the same as to one of its buttons
     (`RequestHeldButton`). */
  scroll-margin-block: var(--size-ring-room);
}

/* What the two answers leave of their line, or a line of its own where it does not fit beside
   them. */
.request-lead {
  flex: 1 1 auto;
}

/* A press on it would end the step, so it is not offered while the step stands. */
.request-lead.is-asking {
  visibility: hidden;
}

/* As narrow as a phone, it is the line above the buttons, and the comment's press, first in the
   row, stays on theirs. Tab takes the lines as they stand. */
@container (width <= 30rem) {
  .request-actions {
    reading-flow: flex-visual;
  }

  .request-lead {
    flex-basis: 100%;
    order: -1;
  }
}

/* What the host puts first stands on the row's left end, its glyph on the axis of the radios,
   which stand the rows' inset in from it: none where the rows have none (`--request-row-inset`). */
:slotted(*) {
  position: relative;
  inset-inline-start: calc(
    var(--request-row-inset, var(--space-3)) + (var(--space-4) - var(--size-control-inline)) / 2
  );
  margin-inline-end: auto;
}

.request-pair {
  display: flex;
  flex: none;
  gap: var(--space-2);
  align-items: center;
}

/* The same weight in both its words, or their room would differ. */
.request-actions .request-onward {
  font-weight: 600;
}
</style>
