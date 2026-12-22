<script setup lang="ts">
/**
 * What a question of a kind other than a choice shows between its words and its answers: the
 * content its kind needs to be decided, each part under a quiet heading.
 *
 * A review shows what to check, which is the question's own words, then the task's outcome, its
 * conditions with what stands behind them (`WorkItemChecks`), the rest behind one press
 * (`RequestReviewSources`), and last, over the answers, that the changes are no longer the ones
 * the person marked read (`data-review-warning`). A goal shows its description and conditions and how much open work stands under it; a task in a
 * goal, its description and its goal by number and title with the goal's conditions. A group of findings shows the
 * goal it proposes, its findings with a box each, ticked at first (`RequestFindings`), which is
 * part of what the form holds (`draft`), and why the agent answers as it does. A condition shows what is
 * removed, and what each rewritten step was and becomes, with the agent's reason. A cancel shows
 * what closes and who holds it, and what the sessions at work answered. A confirmation and a
 * return say all they need in their own words: a confirmation adds the outcome the agent wrote.
 *
 * What the question does not carry is read from its card (`useQuestionItem`) when it first comes
 * into view, and a read that fails says so in place. A
 * task's goal is read after its card, by the reference the card names it by (`useQuestionGoal`);
 * where that read fails or the task stands in no goal now, a line says so in the goal's place.
 * Until all of it has arrived the usual wait stands for the content and for the answers under it
 * (`wait`, which the question hides them by): arriving later, it moved them under the pointer.
 *
 * The root names its kind (`data-kind-subject`) and each part its name (`data-kind-part`), the
 * hooks a check selects them by.
 */
import { computed, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import RequestFindings from '@/features/input-requests/components/RequestFindings.vue'
import RequestReviewSources from '@/features/input-requests/components/RequestReviewSources.vue'
import { useAnswerWords } from '@/features/input-requests/composables/useAnswerWords.ts'
import { useQuestionGoal } from '@/features/input-requests/composables/useQuestionGoal.ts'
import { useQuestionItem } from '@/features/input-requests/composables/useQuestionItem.ts'
import { proposalOf } from '@/features/input-requests/utils/agentProposal.ts'
import { closingRows } from '@/features/input-requests/utils/cancelRows.ts'
import { ticksOf } from '@/features/input-requests/utils/questionKinds.ts'
import type { QuestionKind } from '@/features/input-requests/utils/questionRecord.ts'
import { EMPTY_DRAFT } from '@/features/input-requests/utils/validateAnswers.ts'
import type { RequestDraft } from '@/features/input-requests/utils/validateAnswers.ts'

import WorkItemChecks from '@/entities/work-item/components/WorkItemChecks.vue'
import WorkItemOutcome from '@/entities/work-item/components/WorkItemOutcome.vue'
import { useFileReview } from '@/entities/work-item/composables/useFileReview.ts'

import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import { planningSpaceEntity } from '@/shared/api/platformPlanningRefs.ts'
import { holderName } from '@/shared/lib/actor.ts'
import { useLoadingPresence } from '@/shared/ui/loadingPresence.ts'
import RichText from '@/shared/ui/RichText.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = withDefaults(
  defineProps<{
    entry: InputRequestEntry
    kind: QuestionKind
    /** What it offers to tick takes nothing: a write is out, or nothing here can be written. */
    disabled?: boolean
    draft?: RequestDraft
    partial?: boolean
    related?: readonly InputRequestEntry[]
    /** A discussion already has the card its queue counterpart must read. */
    sourceItem?: WorkItem
  }>(),
  { disabled: false, draft: () => EMPTY_DRAFT, related: () => [], partial: false },
)
const emit = defineEmits<{
  'condition': [id: string]
  'question': [entry: InputRequestEntry]
  'update:draft': [draft: RequestDraft]
  /** Whether some of the content is still being read. */
  'wait': [waiting: boolean]
}>()
const { t } = useI18n()
const wordsOf = useAnswerWords()
const uid = useId()
/** The field a group's findings are ticked in, and what stands ticked at first. */
const ticks = computed(() => {
  const found = ticksOf(props.entry)
  const field = props.entry.request.fields.find(({ id }) => id === found?.field)
  return found && field ? { field, ticks: found } : null
})
const root = ref<HTMLElement | null>(null)
const readsCard = computed(() => ['goal', 'review', 'task'].includes(props.kind))
const { item: readItem, failed } = useQuestionItem(
  () => props.entry,
  () => !props.sourceItem && readsCard.value,
  root,
  () => props.kind === 'review',
)
const item = computed(() => props.sourceItem ?? readItem.value)
/** The question stands on its own task's card, which shows the rest of the task beside it. */
const onCard = computed(() => props.sourceItem !== undefined)
/** Whether the changes are still the ones the person marked read; nothing where none was marked. */
const reading = useFileReview(
  () => item.value ?? { work_item_id: props.entry.request.work_item_id },
  () => planningSpaceEntity(props.entry.target.space_ref).resource_id,
)
const warning = computed(() =>
  props.kind === 'review' && item.value ? reading.warning.value : null,
)
const warningText = computed(() => t(`commits.${warning.value ?? 'changed'}`))
const goal = useQuestionGoal(
  () => props.entry,
  item,
  () => props.kind === 'task',
)
/** The goal of a task as read, the line that stands in its place, or nothing yet. */
const goalPart = () => {
  const read = goal.value
  if (!read) return null
  if (read.status === 'ready')
    return { heading: 'inGoal', rows: [[read.item.reference, read.item.title]] }
  return { note: t(read.status === 'gone' ? 'requests.kinds.noGoal' : 'requests.kinds.goalUnread') }
}
const goalUnread = computed(
  () => props.kind === 'task' && goal.value === null && item.value?.parent !== undefined,
)
const { held, shown: waitShown } = useLoadingPresence(() =>
  item.value ? goalUnread.value : readsCard.value && !failed.value,
)
watch(held, (waiting) => emit('wait', waiting), { immediate: true })
const readNote = computed(() => {
  if (!held.value) return t('requests.kinds.unread')
  return waitShown.value ? t('platform.states.loading') : ''
})
const action = computed(() => props.entry.request.action)
const proposed = computed(() => action.value?.proposed ?? {})
const words = (text: string | undefined | null) => text?.trim() ?? ''
/** A session's answer in the person's words; one the server adds later stands as it came. */
const consentWord = (answer: string) =>
  ['agree', 'moved_out', 'object'].includes(answer)
    ? t(`requests.kinds.consentAnswers.${answer}`)
    : answer
/** Over a group's reason, what the agent proposes: the group's own words say only what it is. */
function whyProposed() {
  const { request } = props.entry
  const proposal = props.kind === 'triage' ? proposalOf(request) : null
  const deed = proposal && wordsOf(request).deed(proposal.option, proposal.until)
  return deed ? t('requests.kinds.whyProposed', { deed }) : undefined
}
/** The parts of the content, each a heading and its text, steps or rows; empty ones go. */
const parts = computed(() => {
  const found = item.value
  const said = {
    description: () =>
      (props.kind === 'goal' || props.kind === 'task') && words(found?.description)
        ? { text: words(found?.description), bare: true }
        : null,
    goal: goalPart,
    conditions: () => {
      if (props.kind === 'triage' && proposed.value.conditions?.length)
        return { heading: 'proposedGoal', steps: proposed.value.conditions }
      if (props.kind === 'task' && goal.value?.status === 'ready') {
        const steps = goal.value.item.checklist.map(({ text }) => text)
        return steps.length ? { heading: 'goalConditions', steps } : null
      }
      const steps = props.kind === 'goal' ? (found?.checklist ?? []).map(({ text }) => text) : []
      return steps.length ? { steps } : null
    },
    under: () =>
      props.kind === 'goal' && action.value?.cancel_list
        ? { note: t('requests.kinds.under', { n: action.value.cancel_list.cancels.length }) }
        : null,
    findings: () => {
      if (ticks.value) return { ticked: ticks.value }
      const items = props.kind === 'triage' ? (proposed.value.items ?? []) : []
      return items.length ? { rows: items.map((one) => [one.reference, one.title]) } : null
    },
    removed: () => {
      const gone = props.kind === 'condition' ? (proposed.value.removed ?? []) : []
      return gone.length ? { steps: gone.map((step) => step.text) } : null
    },
    rewritten: () => {
      const changed = props.kind === 'condition' ? (proposed.value.rewritten ?? []) : []
      return changed.length
        ? { bare: true, pairs: changed.map((step) => [step.from, step.to]) }
        : null
    },
    closes: () => {
      const list = props.kind === 'cancel' ? (action.value?.cancel_list?.cancels ?? []) : []
      return list.length ? { rows: closingRows(list, t('requests.kinds.nobody')) } : null
    },
    consent: () => {
      const answers = props.kind === 'cancel' ? (action.value?.consent ?? []) : []
      return answers.length
        ? {
            rows: answers.map((one) => [
              holderName(one.session),
              [one.answer && consentWord(one.answer), one.reason].filter(Boolean).join(': ') ||
                t('requests.kinds.noConsent'),
            ]),
          }
        : null
    },
    why: () => {
      const reasons: Partial<Record<QuestionKind, string>> = {
        triage: words(proposed.value.why),
        condition: words(action.value?.reason),
      }
      const reason = reasons[props.kind]
      return reason ? { text: reason, label: whyProposed() } : null
    },
    summary: () => {
      const summary = proposed.value.summary
      const done =
        props.kind === 'confirm' && summary && 'done' in summary ? words(summary.done) : ''
      return done ? { heading: 'outcome', text: done } : null
    },
  }
  return Object.entries(said).flatMap(([name, part]) => {
    const shown = part()
    return shown ? [{ name, heading: name, ...shown }] : []
  })
})
const shownParts = computed(() => (held.value ? [] : parts.value))
</script>

<template>
  <div
    ref="root"
    class="kind-subject"
    :data-kind-subject="kind"
  >
    <p
      v-if="held || failed"
      class="kind-note"
      role="status"
    >
      {{ readNote }}
    </p>
    <section
      v-for="part in shownParts"
      :key="part.name"
      class="kind-part"
      :data-kind-part="part.name"
    >
      <p
        v-if="!('bare' in part) && !('note' in part)"
        :id="`${uid}-${part.name}`"
        class="kind-label"
      >
        {{ ('label' in part && part.label) || t(`requests.kinds.${part.heading}`) }}
      </p>
      <RequestFindings
        v-if="'ticked' in part"
        :disabled="disabled"
        :draft="draft"
        :field="part.ticked.field"
        :labelled-by="`${uid}-${part.name}`"
        :ticks="part.ticked.ticks"
        @update:draft="emit('update:draft', $event)"
      />
      <RichText
        v-if="'text' in part"
        :source="part.text"
      />
      <p
        v-if="'note' in part"
        class="kind-note"
      >
        {{ part.note }}
      </p>
      <ul
        v-if="'steps' in part"
        class="kind-list"
      >
        <li
          v-for="(step, index) in part.steps"
          :key="index"
        >
          {{ step }}
        </li>
      </ul>
      <ul
        v-if="'rows' in part"
        class="kind-list"
      >
        <li
          v-for="([lead, rest], index) in part.rows"
          :key="index"
        >
          <span class="kind-lead">{{ lead }}</span> {{ rest }}
        </li>
      </ul>
      <dl
        v-if="'pairs' in part"
        class="kind-pairs"
      >
        <template
          v-for="([from, to], index) in part.pairs"
          :key="index"
        >
          <dt class="kind-label">{{ t('requests.kinds.was') }}</dt>
          <dd class="kind-step">{{ from }}</dd>
          <dt class="kind-label">{{ t('requests.kinds.becomes') }}</dt>
          <dd class="kind-step">{{ to }}</dd>
        </template>
      </dl>
    </section>
    <template v-if="kind === 'review' && item && !held">
      <WorkItemOutcome
        v-if="item.summary"
        class="kind-outcome"
        heading="h4"
        data-kind-part="outcome"
        :item="item"
      />
      <p
        v-else
        class="kind-note"
        data-kind-part="outcome"
      >
        {{ t('requests.kinds.noOutcome') }}
      </p>
      <WorkItemChecks
        class="kind-evidence"
        data-kind-part="evidence"
        :item="item"
        linked
        @condition="emit('condition', $event)"
      />
      <RequestReviewSources
        class="kind-evidence"
        :item="item"
        :on-card="onCard"
        :related="related"
        :partial="partial"
        @question="emit('question', $event)"
      />
      <p
        v-if="warning"
        class="kind-warning"
        role="status"
        :data-review-warning="warning"
      >
        <VIcon
          name="alert"
          :size="14"
        />
        {{ warningText }}
      </p>
    </template>
  </div>
</template>

<style scoped>
/* The parts stand at the record's own step, each heading close over what it heads. */
.kind-subject {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-3);
  min-width: 0;
}

.kind-part {
  display: grid;
  gap: var(--space-1);
  min-width: 0;
  overflow-wrap: anywhere;
}

/* The parts of a review's evidence are set as its other parts are, not as the card's sections. */
.kind-outcome {
  --font-outcome-title: var(--font-detail);
}

.kind-evidence {
  font: var(--font-detail);
}

/* The last thing over the answers: accepting now would accept something not yet read. */
.kind-warning {
  display: flex;
  gap: var(--space-1);
  align-items: baseline;
  margin: 0;
  color: var(--color-warning);
  font: var(--font-detail);
}

.kind-label,
.kind-note {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

/* A list with no marks stands on the column's edge, under its label: indented, a goal's
   conditions started 20px in from «Proposed goal» and 8px past the findings' boxes under it. */
.kind-list {
  display: grid;
  gap: var(--space-1);
  margin: 0;
}

.kind-lead {
  color: var(--color-text-muted);
  font-variant-numeric: tabular-nums;
}

.kind-pairs {
  display: grid;
  gap: var(--space-1);
  margin: 0;
}

.kind-step {
  margin: 0 0 var(--space-2);
}
</style>
