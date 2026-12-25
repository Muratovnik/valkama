<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import InspectorConditionAdd from '@/widgets/work-item-inspector/components/InspectorConditionAdd.vue'
import InspectorDescription from '@/widgets/work-item-inspector/components/InspectorDescription.vue'
import InspectorDiscussion from '@/widgets/work-item-inspector/components/InspectorDiscussion.vue'
import InspectorWatches from '@/widgets/work-item-inspector/components/InspectorWatches.vue'
import StepSaid from '@/widgets/work-item-inspector/components/StepSaid.vue'
import { useCardWrite } from '@/widgets/work-item-inspector/utils/cardWrite.ts'
import { provideCardSteps } from '@/widgets/work-item-inspector/utils/entrySteps.ts'
import { checklistProgress } from '@/widgets/work-item-inspector/utils/inspectorActivity.ts'
import { isBlocked } from '@/widgets/work-item-inspector/utils/openBlockers.ts'
import type { StateMove } from '@/widgets/work-item-inspector/utils/useInspectorWrites.ts'

import { useItemQuestions } from '@/features/input-requests/composables/useItemQuestions.ts'

import StepMark from '@/entities/work-item/components/StepMark.vue'
import WorkItemChecks from '@/entities/work-item/components/WorkItemChecks.vue'
import WorkItemOutcome from '@/entities/work-item/components/WorkItemOutcome.vue'
import { checkedByRun } from '@/entities/work-item/utils/conditionEvidence.ts'

import { uploadImage } from '@/shared/api/imageApi.ts'
import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import type { PlanningTarget } from '@/shared/api/planningTarget.ts'
import { moveFocus, walkFocus } from '@/shared/lib/moveFocus.ts'
import { plainText } from '@/shared/lib/richText.ts'
import { itemPlaceLink } from '@/shared/lib/sentPlace.ts'
import type { TaskPassage } from '@/shared/lib/taskFromText.ts'
import RichText from '@/shared/ui/RichText.vue'
import SectionHeader from '@/shared/ui/SectionHeader.vue'
import SelectionActions from '@/shared/ui/SelectionActions.vue'
import type { SelectedText } from '@/shared/ui/SelectionActions.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import { provideEditorImages } from '@/shared/ui/useEditorImages.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  item: WorkItem
  writable: boolean
  target?: PlanningTarget
  /**
   * Reads the card again after a write, done once what it shows is the write's: a section's
   * write waits on it, so what it disabled stays so until then.
   */
  reread: () => Promise<unknown>
}>()

const emit = defineEmits<{
  /** The owner's cancel of a waiting watch, whoever set it. */
  'cancel-watch': [watchId: string]
  /** What was pressed is about to go, and focus must not go with it. */
  'hold-focus': []
  'refresh': []
  /** The move the outcome was asked for, now that it has one. */
  'resume': [move: StateMove]
  /** The owner takes back the approval of the script a watch waits on. */
  'revoke-script': [watchId: string]
  'tick': [itemId: string, done: boolean]
}>()

const { t } = useI18n()
/**
 * The card's questions, read again whenever its record is: the stream's news of a
 * change reaches them the way it reaches a comment.
 */
const questions = useItemQuestions(
  () => props.target,
  () => props.item,
)
const asking = defineModel<boolean>('asking', { default: false })
watch(questions.waiting, (now) => (asking.value = now), { immediate: true })
/** What was read, for the card's history to name a question by: no read of its own. */
const read = defineModel<readonly InputRequestEntry[]>('questions', { default: () => [] })
watch(questions.entries, (now) => (read.value = now), { immediate: true })
const questionEntries = questions.entries
const answerReads = questions.answerReads
const questionsUnread = questions.unread
const questionsCut = questions.cut
/**
 * The question of the task's review, which heads the card: what to check, what came of the work,
 * what stands behind its conditions and the answers. Once it waited here it keeps its place after
 * the answer too, or it would go from under the person who has just answered it.
 */
const review = shallowRef<string | null>(null)
watch(
  [() => props.item.work_item_id, questions.entries] as const,
  ([identity, now], before) => {
    if (before && identity !== before[0]) review.value = null
    const waits = now.find(
      ({ request }) => request.purpose === 'review' && request.status === 'pending',
    )
    if (waits) review.value = waits.request.request_id
  },
  { immediate: true },
)
const reviewPlace = ref<HTMLElement | null>(null)
const lead = computed(() =>
  review.value && reviewPlace.value ? { id: review.value, place: reviewPlace.value } : null,
)
/** The Refresh pressed goes with the failure it answers. */
function readQuestions() {
  emit('hold-focus')
  void questions.refresh()
}
function answered(entry: InputRequestEntry) {
  questions.changed(entry)
  void props.reread()
}
const discussion = ref<InstanceType<typeof InspectorDiscussion> | null>(null)
const overview = ref<HTMLElement | null>(null)
/** What is done with a passage selected in the description or a comment (`SelectionActions`). */
const quoteAction = computed(() =>
  props.writable
    ? (key: string) => t(`textPlace.${key.endsWith('#description') ? 'comment' : 'reply'}`)
    : undefined,
)
const quote = (selected: SelectedText) => void discussion.value?.quote(selected)
const quoteLink = ({ key, place, text }: SelectedText) => itemPlaceLink(key, place, text, t)
/** A task found in this one, from a passage of its description or of a comment. */
function taskFrom({ key, place, text }: SelectedText): TaskPassage | null {
  if (!props.writable || !props.target) return null
  const { projects, reference } = props.item
  const { space_ref: space } = props.target
  return {
    link: itemPlaceLink(key, place, '', t),
    origin: { created: props.reread, kind: 'item', projects, reference, space },
    text,
  }
}
/** The card's own write is under way: what would send another waits, and all of it stands. */
const saving = useCardWrite()
const checklistSection = ref<HTMLElement | null>(null)
const checklistHead = ref<InstanceType<typeof SectionHeader> | null>(null)
function discussStep(stepId: string) {
  void discussion.value?.discussStep(stepId)
}

/** What a closing guard asks for: the item's outcome, before this move can go on. */
function askOutcome(move: StateMove) {
  return discussion.value?.askOutcome(move)
}

/**
 * After the flush: pressed from another section, Overview has not been shown yet. Focus
 * goes with the view, to the heading of the list, ringed when a key pressed (`moveFocus`):
 * what was pressed stays far above, and the next Tab should start from the list.
 */
async function revealChecklist() {
  await nextTick()
  checklistSection.value?.scrollIntoView({ block: 'start' })
  moveFocus(checklistHead.value?.$el as HTMLElement | undefined, { preventScroll: true })
}
provideCardSteps({
  item: () => props.item,
  refresh: () => emit('refresh'),
  reveal: () => void revealChecklist(),
  revealStep: (id) => void revealStep(id),
})
// A picture pasted into any text of this card — its description, a comment, a reply, an
// answer — is kept for this item, and goes when the item does.
provideEditorImages(
  (file, signal) => uploadImage(props.item.work_item_id, file, signal),
  () => props.item.work_item_id,
)

// A closed item is not waiting on a next step: it reads as a live instruction, and on a
// Done card it was a stale one.
const nextStep = computed(() => {
  const { item } = props
  return !item.open || isBlocked(item) || item.state?.category === 'deferred'
    ? undefined
    : item.checklist.find((step) => !step.done)
})
const steps = computed(() => checklistProgress(props.item))
const stepCount = computed(() =>
  steps.value.total ? t('workItem.checklistProgress', steps.value) : '',
)
/** How many of the ticks a recorded run stands behind, said once for the list. */
const checked = computed(() => {
  const { n, total } = checkedByRun(props.item)
  return total ? t('workItem.evidence.checked', { n, total }) : ''
})
/** Where the next step stands in the list; the only step stands nowhere in particular. */
const nextStepPlace = computed(() => {
  const { checklist } = props.item
  if (!nextStep.value || checklist.length < 2) return ''
  return t('workItem.nextStep.place', {
    at: checklist.indexOf(nextStep.value) + 1,
    total: checklist.length,
  })
})
/** The step's box, which its text labels; one card is open at a time, its ids its own. */
const checklistId = useId()
const stepBox = (stepId: string) => `${checklistId}-${stepId}`
/** After the flush: pressed from another section, Overview has not been shown yet. */
async function revealQuestion(id?: string) {
  await nextTick()
  discussion.value?.revealQuestion(id)
}

async function revealStep(id: string) {
  await nextTick()
  const label = checklistSection.value?.querySelector<HTMLLabelElement>(`[for="${stepBox(id)}"]`)
  if (label) walkFocus(label)
  else await revealChecklist()
}

defineExpose({
  askOutcome,
  readQuestions: questions.readNow,
  revealChecklist,
  revealQuestion,
  revealStep,
})
</script>

<template>
  <div
    ref="overview"
    class="overview"
  >
    <div
      v-if="review"
      ref="reviewPlace"
      data-review-lead
    />
    <!-- A line and the step's words, with no heading of its own: it answers the question
         the card is opened with, and a heading stood over one sentence. -->
    <div
      v-if="nextStep"
      class="next-step"
    >
      <p class="next-step-label">
        {{ t('workItem.nextStep.label') }}
        <template v-if="nextStepPlace">
          <span aria-hidden="true">·</span>
          {{ nextStepPlace }}
        </template>
      </p>
      <p class="next-step-text">
        <RichText
          :source="nextStep.text"
          inline
        />
      </p>
    </div>

    <!-- What the work came to stands over what it was asked to be: a finished task is opened for
         it, and so is one whose review waits right above. -->
    <WorkItemOutcome
      class="overview-outcome"
      :item="item"
      linked
    />

    <InspectorDescription
      :item="item"
      :reread="reread"
      :writable="writable"
      @refresh="emit('refresh')"
    />

    <!-- With no step yet only the way to add one stands here: a heading and a sentence saying
         there are none held the first screen for nothing. A closed card takes no more. -->
    <section
      v-if="item.checklist.length || item.open"
      ref="checklistSection"
      class="overview-section"
    >
      <SectionHeader
        v-if="item.checklist.length"
        ref="checklistHead"
        class="checklist-head focus-landing"
        tabindex="-1"
        :title="t('workItem.checklist')"
        :count="stepCount"
      >
        <template
          v-if="checked"
          #actions
        >
          <span
            class="checklist-checked"
            data-evidence-line
            >{{ checked }}</span
          >
        </template>
      </SectionHeader>
      <!-- A list of wide rows: a step's hint stands beside its control inside the step's own
           row, rather than under its control and over the step after it, or past the
           checklist's edge, far from it. -->
      <ul
        v-if="item.checklist.length"
        class="checklist"
        data-hint-list="wide-rows"
        data-hint-walk
      >
        <!-- The step, its one action at the row's end, and who holds or closed
             it directly under the step's own text. The action used to be a full
             button on a row of its own, so each holder line sat closer to the
             next step than to the one it described. Where a pointer can hover,
             the action comes up under it and the keyboard (`reveal.css`). -->
        <li
          v-for="step in item.checklist"
          :key="step.id"
          class="step-row reveal-row"
        >
          <!-- A checkbox, not a toggle button: a step is done or not done, and
               `aria-pressed` would announce it as a control that stays in.
               The step's text is its label rather than part of the button, so a
               reference in it is a link of its own; a press on the text ticks
               the step as a press on the box does, and a press on a link in it
               follows the link. -->
          <button
            :id="stepBox(step.id)"
            class="step"
            type="button"
            role="checkbox"
            :class="{ done: step.done }"
            :disabled="!writable || saving"
            :aria-checked="step.done"
            @click="emit('tick', step.id, !step.done)"
          >
            <StepMark :done="step.done" />
          </button>
          <label
            class="step-text"
            tabindex="-1"
            :class="{ done: step.done, writable }"
            :for="stepBox(step.id)"
            ><RichText
              :source="step.text"
              inline
          /></label>
          <VButton
            v-if="writable"
            v-tooltip.name="t('checklistComment.discuss')"
            class="step-discuss reveal"
            variant="ghost"
            size="inline"
            :aria-label="t('checklistComment.discussStep', { step: plainText(step.text) })"
            icon
            reach
            @click="discussStep(step.id)"
          >
            <VIcon
              name="message-square"
              :size="16"
            />
          </VButton>
          <StepSaid
            class="step-below"
            :item="item"
            :step="step"
          />
          <!-- The mark and its confirmation each on a line of their own under the holder: in the
               holder's line, which never wraps, they pushed its name to a letter a line on a
               phone. -->
          <span
            v-if="step.by_previous_holder"
            class="step-previous"
            data-mark="by-previous-holder"
            >{{ t('workItem.facts.byPreviousHolder') }}</span
          >
          <VButton
            v-if="writable && step.by_previous_holder"
            class="step-confirm"
            size="compact"
            :disabled="saving"
            :aria-label="
              t('workItem.closeActions.mark.confirmStep', { step: plainText(step.text) })
            "
            @click="emit('tick', step.id, true)"
            >{{ t('workItem.closeActions.mark.confirm') }}</VButton
          >
        </li>
      </ul>
      <InspectorConditionAdd
        v-if="item.open && writable"
        :key="item.work_item_id"
        :item="item"
        :reread="reread"
        @refresh="emit('refresh')"
      />
    </section>

    <WorkItemChecks
      class="overview-evidence"
      :item="item"
    />
    <InspectorWatches
      :item="item"
      :writable="writable"
      @cancel="(watchId) => emit('cancel-watch', watchId)"
      @revoke="(watchId) => emit('revoke-script', watchId)"
    />
    <InspectorDiscussion
      ref="discussion"
      :item="item"
      :lead="lead"
      :questions="questionEntries"
      :answer-reads="answerReads"
      :questions-cut="questionsCut"
      :questions-unread="questionsUnread"
      :reread="reread"
      :writable="writable"
      @answered="answered"
      @read-questions="readQuestions"
      @refresh="emit('refresh')"
      @resume="(move) => emit('resume', move)"
    >
      <template #executor><slot name="executor" /></template>
    </InspectorDiscussion>
    <SelectionActions
      :action="quoteAction"
      :link="quoteLink"
      :task="taskFrom"
      :within="overview"
      @act="quote"
    />
  </div>
</template>

<style scoped src="./InspectorOverview.css"></style>

<style scoped src="@/shared/ui/reveal.css"></style>
