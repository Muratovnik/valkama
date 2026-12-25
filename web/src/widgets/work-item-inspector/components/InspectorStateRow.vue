<script setup lang="ts">
/**
 * The state's row of the card's facts (`InspectorFacts`): where the item stands, said once, by the
 * control that changes it. The chip is the menu; a refused write is the host's to show, and the
 * chip keeps naming what the item has, so the same change can be asked again.
 *
 * A move that closes work or puts it off is not sent as it is chosen: putting off opens the
 * window that asks until when, and cancelling asks its reason in place, or, for a goal or a
 * stage with work under it, opens the window that lists what closes with it
 * (`provideInspectorClosing`). An accepted open goal or stage stands in no state, so its menu
 * offers only what can be done to it: confirm its close while it awaits that, put it off, cancel
 * it. While it awaits confirmation, «Confirm close» also stands beside its state. Its start can be
 * left to the person's word from the same menu; while it waits for that word, the row says so and
 * «Start» stands beside the state.
 *
 * A return from review shows the notes on lines that wait and sends them with its reason, as the
 * review's own answer does; either of the two says what to fix.
 *
 * Completing a task with conditions still open is sent without that question: the server
 * refuses it at this revision, and the refusal says why and leads to the conditions. The
 * question used to ask for a confirmation of a close that could not happen.
 *
 * A deferred state shows its terms and the whole reason in plain sight, never behind a press: the
 * reader opens put-off work to learn why it waits. A pending question
 * beside the state leads to its answer on Overview.
 *
 * A task at work that nobody works on says that it waits, as a tile and a list row do
 * (`stateMark`); the menu goes on naming the states of the workflow, the one it is in checked.
 *
 * Until its space is read the state is the menu it will be, naming only where the item is, so
 * nothing moves when the space answers.
 */
import { computed, nextTick, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useDraftSpace } from '@/widgets/work-item-inspector/utils/tabDraft.ts'
import { injectInspectorClosing } from '@/widgets/work-item-inspector/utils/useInspectorClosing.ts'
import type { ClosingAction } from '@/widgets/work-item-inspector/utils/useInspectorClosing.ts'
import type { FactChange } from '@/widgets/work-item-inspector/utils/useInspectorWrites.ts'
import { putOffWords } from '@/widgets/work-item-inspector/utils/workEventWords.ts'

import CancelReasonStrip from '@/features/work-item-closing/CancelReasonStrip.vue'

import FacetChoiceMark from '@/entities/work-item/components/FacetChoiceMark.vue'
import ReviewNoteDrafts from '@/entities/work-item/components/ReviewNoteDrafts.vue'
import { useFacetChoices } from '@/entities/work-item/composables/useFacetChoices.ts'
import type { FacetChoiceOption } from '@/entities/work-item/composables/useFacetChoices.ts'
import { useMarkWords } from '@/entities/work-item/composables/useMarkWords.ts'
import { noteKey, notesFit, notesFor, withNotes } from '@/entities/work-item/utils/reviewNotes.ts'
import { stateMark } from '@/entities/work-item/utils/standingMark.ts'
import { stateMovePrompt } from '@/entities/work-item/utils/stateMovePrompt.ts'

import type { PlanningWorkflow, WorkItem } from '@/shared/api/planningModel.ts'
import type { PlanningTarget } from '@/shared/api/planningTarget.ts'
import { plainText } from '@/shared/lib/richText.ts'
import { usePutOffDay } from '@/shared/lib/usePutOffDay.ts'
import { useStateName } from '@/shared/lib/useStateName.ts'
import type { ChoiceOption } from '@/shared/ui/choiceControls.ts'
import ChoiceSelect from '@/shared/ui/ChoiceSelect.vue'
import ConfirmStrip from '@/shared/ui/ConfirmStrip.vue'
import InfoTip from '@/shared/ui/InfoTip.vue'
import ReasonStrip from '@/shared/ui/ReasonStrip.vue'
import RichText from '@/shared/ui/RichText.vue'
import SemanticState from '@/shared/ui/SemanticState.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  asking: boolean
  busy: boolean
  item: WorkItem
  spaceReading: boolean
  workflow: PlanningWorkflow | null
  writable: boolean
  /** Where the item lies, for reading what a note on lines points at. */
  target?: PlanningTarget
}>()

const emit = defineEmits<{ fact: [change: FactChange]; question: [] }>()

const { t } = useI18n()
const { say } = useMarkWords()
const stateName = useStateName()
const closing = injectInspectorClosing()
const mark = computed(() => stateMark(props.item, 'glyph-word'))
const here = computed(() => say(mark.value.text))
const standing = computed(() => mark.value.value ?? '')

const day = usePutOffDay()
/**
 * Until when it is put off, as the owner reads a day, the count of new comments or both, or the
 * card whose close it waits on, and why. It stands behind an «i» after the state: the state says
 * that the work is put off, and the terms are asked about once.
 */
const deferral = computed(() => {
  const put = props.item.deferred
  if (!put || props.item.state?.category !== 'deferred') return null
  const until = putOffWords(
    { comments: put.until_comments, item: put.until_item, until: put.until },
    t,
    day,
  )
  return { until: `${t('workItem.closeActions.deferred.label')} ${until}`, reason: put.reason }
})
const deferralLabel = computed(() => plainText(deferral.value?.until ?? ''))

/** Since when an accepted goal waits for the person's word to start. */
const onWord = computed(() => {
  const wait = props.item.start_on_word
  return wait ? t('workItem.closeActions.onWord.since', { since: day(wait.since) }) : ''
})

/** The value an accepted open goal's menu names where it stands by: it is in no state. */
const HERE = 'standing'
/** A menu value that starts a closing action rather than naming a state. */
const ACTION = 'action:'
type Option = ChoiceOption & { mark?: FacetChoiceOption['mark'] }

const facetChoices = useFacetChoices()
const stateChoice = (state: Pick<NonNullable<WorkItem['state']>, 'key' | 'name' | 'category'>) =>
  ({ facet: 'state', value: state.key, state }) as const

/**
 * The states this item may move to, which is the workflow's answer, not a list: in its order, the
 * ones that end the work last, so a slip past a working state does not close it.
 */
const moves = computed(() => {
  const workflow = props.workflow
  const from = props.item.state
  if (!workflow || !from) return []
  const allowed = new Set(
    workflow.transitions
      .filter((transition) => transition.from === from.state_id)
      .map((transition) => transition.to),
  )
  return facetChoices(
    workflow.states
      .filter((state) => allowed.has(state.state_id))
      .sort((one, other) => Number(one.is_terminal) - Number(other.is_terminal))
      .map((state) => stateChoice(state)),
  )
})

/** An accepted open goal or stage, whose standing is derived and whose menu holds its actions. */
const derived = computed(() => props.item.state === null && props.item.container_state !== null)
const awaiting = computed(() => props.item.container_state === 'awaiting_confirmation')
const closes = computed(() => props.writable && closing !== null && derived.value)
/** An action whose state the workflow lacks is not offered: it would lead nowhere. */
const leadsTo = (category: string) =>
  props.workflow?.states.some((state) => state.category === category) ?? false
const confirmable = computed(() => closes.value && awaiting.value && leadsTo('completed'))
const actions = computed<Option[]>(() => {
  if (!closes.value) return []
  const offered = {
    confirm: confirmable.value,
    hold: !awaiting.value && !props.item.start_on_word,
    defer: true,
    cancel: leadsTo('cancelled'),
  }
  return (['confirm', 'hold', 'defer', 'cancel'] as const)
    .filter((action) => offered[action])
    .map((action) => ({
      value: `${ACTION}${action}`,
      label: t(`workItem.closeActions.action.${action}`),
    }))
})

/**
 * The menu names where the item is, checked and not choosable, above where it can go; each
 * with its dot, as the chip draws the state it is in.
 */
const stateOptions = computed<Option[]>(() => {
  if (derived.value) return [{ value: HERE, label: here.value, disabled: true }, ...actions.value]
  const { state } = props.item
  const current = state ? facetChoices([stateChoice(state)]) : []
  return [...current.map((at) => ({ ...at, disabled: true })), ...moves.value]
})
const movable = computed(
  () =>
    actions.value.length > 0 ||
    (props.writable &&
      props.item.state !== null &&
      (moves.value.length > 0 || (props.spaceReading && !props.workflow))),
)

type MoveField = 'complete' | 'to_check' | 'to_fix' | 'reason'
const prompt = shallowRef<{ field: MoveField; key: string; name: string; revision: number } | null>(
  null,
)
/** The notes on lines written over this review, which only a return to work carries. */
const draftSpace = useDraftSpace()
const notesOf = computed(() => noteKey(draftSpace(), props.item.work_item_id))
const notes = computed(() =>
  props.item.state?.category === 'review' ? notesFor(notesOf.value) : [],
)
const returns = computed(() => prompt.value?.field === 'to_fix')
/** The notes say what to fix, so the field may stay empty. */
const notesSay = computed(() => returns.value && notes.value.length > 0)
/** The words and the notes were too long to go together, until a note is taken off. */
const tooLong = shallowRef(false)
const tooLongReason = computed(() => (tooLong.value ? t('reviewLines.full') : ''))
watch(notes, () => {
  tooLong.value = false
})
const choice = useTemplateRef<{ focusTrigger: () => void }>('choice')

function dismissPrompt() {
  prompt.value = null
  tooLong.value = false
}

function focusState() {
  void nextTick(() => choice.value?.focusTrigger?.())
}

function cancelPrompt() {
  if (props.busy) return
  dismissPrompt()
  focusState()
}

/** A cancel's reason, asked here as any other move's words are. */
const cancelTo = computed(() => closing?.asking.value ?? null)
function keepWork() {
  closing?.dismiss()
  focusState()
}
function cancelled() {
  closing?.done()
  focusState()
}
/** The cancel closes other work too: it goes on in the window that lists it. */
const showCancelled = (reason: string) => closing?.list(reason)

const reasonStrip = useTemplateRef<{ takeFocus: () => void }>('reasonStrip')
const focusReason = () => reasonStrip.value?.takeFocus()
const row = useTemplateRef<HTMLElement>('row')
watch(
  [() => props.item.work_item_id, () => props.item.state?.state_id, () => props.writable],
  ([item], [before]) => {
    // The move is made and the prompt goes: the focus it held stays on this card's state.
    const held = row.value?.querySelector('.state-move-prompt')?.contains(document.activeElement)
    dismissPrompt()
    if (held && item === before) focusState()
  },
)

function submitPrompt(text = '') {
  const target = prompt.value
  if (!target || props.busy || !props.writable) return
  const move = { state: target.key, expected_revision: target.revision }
  if (target.field === 'complete') {
    cancelPrompt()
    emit('fact', move)
  } else if (target.field === 'to_check') emit('fact', { ...move, to_check: text })
  else if (!notesSay.value) emit('fact', { ...move, reason: text })
  // What to fix is the reason of the move that returns the work, and the notes go with it.
  else if (notesFit(text, notes.value)) {
    const sent = { of: notesOf.value, rows: notes.value }
    emit('fact', { ...move, reason: withNotes(text, sent.rows), sent })
  } else tooLong.value = true
}

/** Absent rather than false while nothing is out: the button then takes a press. */
const writing = computed(() => props.busy || undefined)

/** The person's word: agents can take the work under the goal from now on. */
function start() {
  if (!props.busy) emit('fact', { start: 'now' })
}

function confirmClose() {
  if (props.busy) return
  dismissPrompt()
  closing?.start('confirm')
}

const openConditions = computed(() => props.item.checklist.some((step) => !step.done))

function askMove(value: string) {
  const target = props.workflow?.states.find((state) => state.key === value)
  const field = stateMovePrompt(props.item.state?.category, target?.category)
  if (!target || !field || !props.writable || props.busy) return false
  if (field === 'cancel' || field === 'defer') {
    if (!closing) return false
    closing.start(field, value)
  } else if (field === 'complete' && openConditions.value) {
    closing?.dismiss()
    dismissPrompt()
    emit('fact', { state: target.key, expected_revision: props.item.revision })
  } else {
    closing?.dismiss()
    prompt.value = {
      key: target.key,
      name: stateName(target),
      field,
      revision: props.item.revision,
    }
  }
  return true
}

function requestMove(value: string) {
  return (
    value === props.item.state?.key ||
    (moves.value.some(({ value: allowed }) => allowed === value) && askMove(value))
  )
}

/**
 * The chip stays enabled while a write is in flight: disabling the control
 * that has focus drops focus to the page, which is where a keyboard move left
 * the reader. A move asked during another write is not sent.
 */
function move(value: string) {
  if (props.busy || value === props.item.state?.key || value === HERE) return
  if (value === prompt.value?.key) return
  dismissPrompt()
  if (value === `${ACTION}hold`) {
    emit('fact', { start: 'word' })
    return
  }
  if (value.startsWith(ACTION)) {
    closing?.start(value.slice(ACTION.length) as ClosingAction)
    return
  }
  if (!askMove(value)) emit('fact', { state: value })
}

defineExpose({ requestMove })
</script>

<template>
  <div
    ref="row"
    class="card-row card-facts"
    data-fact="state"
  >
    <span class="card-row-label beside-chip trimmed-word">{{ t('workItem.state') }}</span>
    <div class="card-row-value">
      <ChoiceSelect
        v-if="movable"
        ref="choice"
        class="card-state"
        size="fact"
        :model-value="item.state?.key ?? HERE"
        :options="stateOptions"
        :label="t('workItem.head.state', { state: here })"
        @update:model-value="move"
      >
        <template #option="{ option }">
          <FacetChoiceMark
            v-if="(option as Option).mark"
            :mark="(option as Option).mark!"
          />
          <SemanticState
            v-else-if="option.value === HERE"
            dimension="work-item-state"
            :state="standing"
            :label="here"
          />
          <span
            v-else
            class="card-state-action"
            >{{ option.label }}</span
          >
        </template>
        <template #value>
          <SemanticState
            dimension="work-item-state"
            :state="standing"
            :label="here"
          />
        </template>
      </ChoiceSelect>
      <span
        v-else
        class="card-fact"
      >
        <SemanticState
          class="card-state"
          dimension="work-item-state"
          :state="standing"
          :label="here"
        />
      </span>
      <InfoTip
        v-if="deferral"
        :label="deferralLabel"
        interactive
      >
        <span
          class="deferral"
          data-hindrance="deferred"
        >
          <RichText
            class="deferral-until"
            :source="deferral.until"
            inline
          />
          <RichText
            v-if="deferral.reason"
            :source="deferral.reason"
            inline
          />
        </span>
      </InfoTip>
      <div
        v-if="onWord"
        data-hindrance="on-word"
        class="on-word"
      >
        <VIcon
          name="withheld"
          :size="14"
        />
        <span>{{ onWord }}</span>
      </div>
      <VButton
        v-if="onWord && closes"
        class="card-start"
        size="compact"
        :aria-disabled="writing"
        @click="start"
        >{{ t('workItem.closeActions.onWord.start') }}</VButton
      >
      <VButton
        v-if="confirmable"
        class="card-confirm-close"
        size="compact"
        data-closing="confirm"
        @click="confirmClose"
        >{{ t('workItem.closeActions.action.confirm') }}</VButton
      >
      <!-- A verb, not a state: the state's dot already says an agent waits, and this goes
           to the question on Overview. -->
      <VButton
        v-if="asking"
        v-tooltip.clipped="t('requests.answerQuestion')"
        class="card-question"
        variant="ghost"
        size="compact"
        @click="emit('question')"
      >
        <VIcon
          name="message-square"
          :size="16"
        />
        <span class="card-question-word trimmed-word one-line">{{
          t('requests.answerQuestion')
        }}</span>
      </VButton>
    </div>
    <ConfirmStrip
      v-if="prompt?.field === 'complete'"
      class="state-move-prompt"
      :message="t('workItem.stateMove.complete', { reference: item.reference, state: prompt.name })"
      :confirm-label="t('workItem.stateMove.close')"
      :cancel-label="t('workItem.cancel')"
      @confirm="submitPrompt()"
      @cancel="cancelPrompt"
    />
    <ReasonStrip
      v-else-if="prompt"
      ref="reasonStrip"
      :key="prompt.key"
      class="state-move-prompt"
      :label="t(`workItem.stateMove.${prompt.field}.label`)"
      :message="t('workItem.stateMove.question', { state: prompt.name })"
      :missing="t(`workItem.stateMove.${prompt.field}.missing`)"
      :busy="busy"
      :said="notesSay"
      :failure="tooLongReason"
      :confirm-label="t('workItem.stateMove.submit')"
      :cancel-label="t('workItem.cancel')"
      @confirm="submitPrompt"
      @cancel="cancelPrompt"
    >
      <ReviewNoteDrafts
        v-if="returns"
        :of="notesOf"
        :target="target"
        :disabled="busy"
        @emptied="focusReason"
      />
    </ReasonStrip>
    <CancelReasonStrip
      v-if="cancelTo"
      class="state-move-prompt"
      :item="item"
      :state="cancelTo"
      @close="keepWork"
      @done="cancelled"
      @list="showCancelled"
    />
  </div>
</template>

<style scoped src="./InspectorFactRows.css"></style>

<style scoped>
/* A chip is as wide as what it names, not the row. */
.card-state {
  flex: 0 0 auto;
  max-width: 100%;
}

/* Match the state chip's painted height while retaining the whole row as a target. */
.card-row-value :is(.card-question, .card-confirm-close, .card-start) {
  border-block: var(--space-1) solid transparent;
  background-clip: padding-box;

  &:hover:not(:disabled, [aria-disabled='true']) {
    background-clip: padding-box;
  }
}

/* «Answer» speaks in the state chip's word beside it, trimmed to its letters as that word is,
   so the two stand on one baseline with the row's name. */
.card-question-word {
  font: var(--font-name);
}

.deferral {
  display: grid;
  gap: var(--space-1);
  overflow-wrap: anywhere;
}

.deferral-until {
  font: var(--font-name);
}

/* The size and the inset of the waits listed under it (`InspectorHindrances`), so both read as
   one list. */
.on-word {
  display: grid;
  flex-basis: 100%;
  grid-template-columns: auto minmax(0, 1fr);
  gap: var(--space-2);
  align-items: baseline;
  min-width: 0;
  font: var(--font-line);
  overflow-wrap: anywhere;
}

/* What a move asks stands under the state, across the card. */
.state-move-prompt {
  grid-column: 1 / -1;
}

.card-state-action {
  font: var(--font-name);
}
</style>
