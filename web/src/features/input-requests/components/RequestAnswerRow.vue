<script setup lang="ts">
/**
 * The answers of a question of a kind other than a choice: a line that says what comes of one,
 * and under it a row of buttons (`data-request-answers`), one press each.
 *
 * What the agent proposes is the row's main button and stands first, but for while a day of the
 * person's own is being chosen: then Put off is, or a press meant for that day went with the
 * agent's. A question nobody proposes
 * an answer to has no main button, so none of its answers reads as the expected one. The row
 * holds three buttons, and an answer past them stands in the menu after them: a fourth button
 * went to a line of its own in a record of ordinary width.
 *
 * The line (`data-request-effect`) says what comes of the proposal, or of the first answer, named,
 * where there is none; of the answer that puts off while its choice of a day stands open; and of
 * an answer that cancels work while it asks. Every other button says what comes of it in its
 * hint. The line holds the room of all it can come to say, so its words change and nothing moves.
 *
 * An answer that cannot be taken back asks first, as Don't answer does, and in the same way: its
 * own box says Back, so a second press without moving only goes back, the box beside it says the
 * deed in the danger's ink, and the line names that deed with its consequences, which are
 * announced. The other answers wait while it asks: «Approve» left alive beside «go ahead?» read as
 * the way to go ahead, and gave the opposite answer. An answer
 * from the menu has no box of its own: the box beside the menu says Back, and the one before it
 * the deed. Every box holds room for each word it can come to say. The answer that puts the
 * question off opens its choice of a day in place (`later`), and says so.
 *
 * An answer that cannot be sent yet (`blocked`), as a group's with no finding ticked, is
 * unavailable, and why stands under the answers at their end, as it stands under an unavailable
 * Put off. Its box is unavailable only while it says its own answer: as the box an asking
 * confirms in, it confirms. That line holds the room of each reason an answer can come to give
 * (`blockable`), so a tick taken away or given back moves nothing under it: given its room only
 * while it stood, it moved the next question down and up. While the choice of a day stands open,
 * a reason that blocks it too stands under its Put off alone, and this line keeps only its room:
 * said in both places, it read twice on one screen. The answers it blocks name it there
 * (`blockedId`, which the foot gives both).
 *
 * Wider together than a whole line, the buttons wrap among themselves inside it, each line ending
 * at the row's end, the menu with the last answer: held to one line, a task's answers ran 121px past the record at 390px in
 * Russian, its last answer out of the window. What the host puts in the slot, the mark that leaves
 * the start of the work to the person's word and the check of a lost write, stands at the start of
 * their line.
 */
import { computed, nextTick, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import RequestButtons from '@/features/input-requests/components/RequestButtons.vue'
import RequestHeldButton from '@/features/input-requests/components/RequestHeldButton.vue'
import { answerRow, stepPlaces } from '@/features/input-requests/utils/answerRow.ts'
import { opensPart } from '@/features/input-requests/utils/questionRecord.ts'
import type { KindAnswer } from '@/features/input-requests/utils/questionRecord.ts'

import { dependentCount } from '@/entities/work-item/utils/cancelImpact.ts'

import type { CancelList } from '@/shared/api/inputRequestAction.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VMenu from '@/shared/ui/VMenu.vue'

const props = defineProps<{
  answers: readonly KindAnswer[]
  /** The answer whose step of asking stands, by its place among them. */
  asking: number | null
  /** The id of the reason a blocked answer names, wherever it stands. */
  blockedId: string
  busy: boolean
  disabled: boolean
  /** What the last answer would cancel, as the server's refusal listed it to be confirmed. */
  listed: CancelList | null
  /** What an answer opens before it is sent (`opensPart`): its id, and whether it is open. */
  part: { controls: string; open: boolean } | null
  sending: boolean
}>()
const emit = defineEmits<{
  /** A press on an answer, by its place; `confirmed` once its step of asking was answered. */
  'answer': [index: number, confirmed: boolean]
  'way-out': []
}>()
const { t } = useI18n()
const root = ref<HTMLElement | null>(null)
const effectId = useId()
/** Absent rather than false, because `aria-disabled="false"` is a claim and not a default. */
const busyMark = computed(() => props.busy || undefined)
const row = computed(() => answerRow(props.answers))
/** The boxes a step of asking takes, or none while none stands. */
const places = computed(() =>
  props.asking === null ? null : stepPlaces(props.asking, row.value.shown.length),
)
const asked = computed(() => (props.asking === null ? undefined : props.answers[props.asking]))
/** A lone answer that asks has no box beside it, so its asking brings one. */
const loneStep = computed(() =>
  places.value && places.value.confirm < 0 ? asked.value : undefined,
)

/** What a refused answer cancels beside what its question asked about, counted. */
const impact = computed(() => {
  const { listed } = props
  if (!listed || !asked.value?.cancels) return ''
  return t('requests.kinds.impact', {
    count: listed.cancels.length,
    waiting: dependentCount(listed),
  })
})
/** A sentence that goes on after what names it. */
const goingOn = (sentence: string) =>
  `${sentence.charAt(0).toLocaleLowerCase()}${sentence.slice(1)}`
const askingOf = ({ effect, word }: KindAnswer) =>
  effect
    ? t('requests.record.asked', { deed: word, effect: goingOn(effect) })
    : t('requests.record.askedBare', { deed: word })
/** What comes of an answer, which the line names since it stands over all of them. */
const tellsOf = ({ effect, word }: KindAnswer) =>
  effect && t('requests.kinds.tells', { deed: word, effect: goingOn(effect) })
/** What the line says of the answer it speaks of first, which it names unless it is approved. */
const firstTells = (answer: KindAnswer) => (answer.approves ? answer.effect : tellsOf(answer))
/** The answer the line speaks of while nothing is asked and no day is being chosen. */
const first = computed(() => (props.answers[0] ? firstTells(props.answers[0]) : ''))
/** The same with the start of its work the other way, which a press on the mark brings. */
const firstOtherwise = computed(() => {
  const answer = props.answers[0]
  return answer?.start ? firstTells({ ...answer, effect: answer.start.otherwise }) : ''
})
const partEffect = computed(() => {
  const opening = props.answers.find((answer) => opensPart(answer))
  return opening ? tellsOf(opening) : ''
})
/** The line speaks of the answer whose part stands open, not of the first one. */
const ofPart = computed(() => Boolean(props.part?.open && partEffect.value))
const effect = computed(() => (ofPart.value ? partEffect.value : first.value))
const askedWords = computed(() => (asked.value ? impact.value || askingOf(asked.value) : ''))
/** Everything the line can come to say, each in its cell, so it is as tall as the tallest. */
const effects = computed(() => [
  ...new Set(
    [
      first.value,
      firstOtherwise.value,
      partEffect.value,
      impact.value,
      ...props.answers.map((answer) => (answer.twoStep ? askingOf(answer) : '')),
    ].filter(Boolean),
  ),
])

/** Why an answer cannot be sent yet, under the answers; empty while each can. */
const blockedBy = computed(() => props.answers.find((answer) => answer.blocked))
/** Every reason an answer can come to give under the answers, one a line: the line's room. */
const blockedRoom = computed(() =>
  [
    ...new Set(
      props.answers.flatMap(({ blockable }) => (blockable === undefined ? [] : [blockable])),
    ),
  ].join('\n'),
)
/** The reason stands here, unless the open choice of a day, which it blocks too, says it there. */
const blockedWhy = computed(() => {
  const saidThere =
    props.part?.open && props.answers.some((answer) => answer.later && answer.blocked)
  return saidThere ? '' : (blockedBy.value?.blocked ?? '')
})

/**
 * What the box that confirms says: the deed, and how many pieces of work it takes unless the
 * server's list stands over it, which counts them anew.
 */
const confirming = computed(() =>
  impact.value ? (asked.value?.deed ?? '') : (asked.value?.word ?? ''),
)
/** What a box says now, in which ink, and what it holds room for. */
const boxes = computed(() =>
  row.value.shown.map((answer, at) => {
    const box = {
      away: false,
      blocked: false,
      controls: undefined as string | undefined,
      expanded: undefined as boolean | undefined,
      hint: '',
      room: roomAt(at),
      why: undefined as string | undefined,
    }
    if (places.value?.back === at)
      return { ...box, away: true, variant: 'secondary' as const, word: t('requests.back') }
    if (places.value?.confirm === at)
      return { ...box, variant: 'danger' as const, why: effectId, word: confirming.value }
    const opens = opensPart(answer) ? props.part : null
    const told = at === 0 && !ofPart.value && effect.value ? effectId : undefined
    return {
      ...box,
      // Unavailable only while it says its own answer: lent to an asking, it confirms that.
      blocked: Boolean(answer.blocked) || places.value !== null,
      controls: opens?.open ? opens.controls : undefined,
      expanded: opens?.open,
      // One that waits says why alone, not what it would do.
      hint: told || answer.blocked ? '' : answer.effect,
      why: answer.blocked ? props.blockedId : told,
      variant: answer.approves && !props.part?.open ? ('primary' as const) : ('secondary' as const),
      word: answer.label,
    }
  }),
)
/** Every word a box can come to say, one a line. */
function roomAt(at: number) {
  const { shown } = row.value
  const steps = props.answers.flatMap((answer, index) => {
    if (!answer.twoStep) return []
    const { back, confirm } = stepPlaces(index, shown.length)
    const { word } = answer.widest ?? answer
    return [...(back === at ? [t('requests.back')] : []), ...(confirm === at ? [word] : [])]
  })
  const own = shown[at]
  return [(own?.widest ?? own)?.label ?? '', ...steps].join('\n')
}
/** The answers past the row's, in its menu; one that asks is asked once the menu has gone. */
const more = computed(() =>
  row.value.more.map(({ answer, index }) => ({
    key: String(index),
    kind: 'action' as const,
    label: answer.label,
    disabled: props.disabled || props.busy || Boolean(answer.blocked) || places.value !== null,
    opens: true,
    select: () => void pressMore(index),
  })),
)

function focusWayOut() {
  root.value?.querySelector<HTMLElement>('.request-way-out')?.focus({ preventScroll: true })
}
async function pressMore(index: number) {
  emit('answer', index, false)
  await nextTick()
  focusWayOut()
}
/** A box: its own answer, the way back from a step, or the answer that step asks for. */
function press(at: number) {
  if (places.value?.back === at) {
    emit('way-out')
    focusWayOut()
  } else if (props.asking !== null && places.value?.confirm === at)
    emit('answer', props.asking, true)
  else emit('answer', at, false)
}
defineExpose({ focusWayOut })
</script>

<template>
  <div
    ref="root"
    class="request-actions"
  >
    <div
      v-if="effects.length"
      class="request-effects"
    >
      <p
        v-for="words in effects"
        :key="words"
        class="request-effect-room"
        aria-hidden="true"
      >
        {{ words }}
      </p>
      <p
        v-if="asked"
        :id="effectId"
        class="request-asked"
        role="alert"
      >
        {{ askedWords }}
      </p>
      <p
        v-else
        :id="effectId"
        class="request-effect"
        data-request-effect
      >
        {{ effect }}
      </p>
    </div>
    <div class="request-check"><slot /></div>
    <RequestButtons
      class="request-pair"
      :sending="sending"
      data-request-answers
    >
      <div
        v-for="(box, at) in boxes"
        :key="at"
        class="request-box"
      >
        <RequestHeldButton
          v-tooltip.detail="box.hint"
          :class="{ 'request-way-out': box.away }"
          :aria-controls="box.controls"
          :aria-describedby="box.why"
          :aria-disabled="busyMark"
          :aria-expanded="box.expanded"
          :disabled="disabled || box.blocked"
          :room="box.room"
          :variant="box.variant"
          @click="press(at)"
          >{{ box.word }}</RequestHeldButton
        >
        <VMenu
          v-if="more.length && at === boxes.length - 1"
          :entries="more"
          :label="t('requests.kinds.more')"
        />
      </div>
      <VButton
        v-if="loneStep"
        variant="danger"
        :aria-describedby="effectId"
        :aria-disabled="busyMark"
        :disabled="disabled"
        @click="emit('answer', asking ?? -1, true)"
        >{{ confirming }}</VButton
      >
    </RequestButtons>
    <div
      v-if="blockedRoom || blockedWhy"
      class="request-blocked-place"
      :data-room="blockedRoom"
    >
      <p
        v-if="blockedWhy"
        :id="blockedId"
        class="request-blocked"
      >
        {{ blockedWhy }}
      </p>
    </div>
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
  scroll-margin-block: var(--size-ring-room);
}

/* What comes of an answer, a line of its own over the buttons, ending where they do. Each thing
   it can say stands unseen in the same cell, so it is as tall as the tallest of them. */
.request-effects {
  display: grid;
  flex: 1 1 100%;
  grid-template-columns: minmax(0, 1fr);

  > * {
    grid-area: 1 / 1;
    margin: 0;
    font: var(--font-detail);
    text-align: end;
  }
}

.request-effect-room {
  visibility: hidden;
}

.request-effect {
  color: var(--color-text-muted);
}

.request-asked {
  color: var(--color-text);
}

/* The start of the buttons' line; empty, it takes nothing of it. */
.request-check {
  display: flex;
  flex: 1 1 auto;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;

  &:empty {
    display: none;
  }
}

/* The buttons shrink only on a line they cannot fit as one: a row breaks its lines by each part's
   whole width, so beside what comes before them they still go to the next line together, and only
   there, wider than all of it, wrap inside it, each line ending at the row's end. */
.request-pair {
  display: flex;
  flex: 0 1 auto;
  flex-wrap: wrap;
  gap: var(--space-2);
  justify-content: flex-end;
  align-items: center;
  min-width: 0;
}

/* An answer's box; the last one carries the menu of the rest, which alone on a line of its own
   read as a control of something else. */
.request-box {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  min-width: 0;
}

/* Why an answer is unavailable: a line of its own under the answers, at their end, as tall as
   the tallest reason it holds the room of, which stands unseen in the same cell. */
.request-blocked-place {
  display: grid;
  flex-basis: 100%;
  grid-template-columns: minmax(0, 1fr);

  > *,
  &::before {
    grid-area: 1 / 1;
  }

  &::before {
    content: attr(data-room);
    white-space: pre-line;
    visibility: hidden;
  }
}

.request-blocked,
.request-blocked-place::before {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
  text-align: end;
}
</style>
