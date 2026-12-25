<script setup lang="ts">
/**
 * «Cancel goal»: everything open under a goal or a stage closes with it, so the window shows that
 * list before anything closes, and the press names how many cards it cancels.
 *
 * Opening or retrying reads the server's list, including an empty one, without writing.
 * Only confirmation sends the cancel with the token of the list shown. When the
 * work under it changed in between, a task filed, a holder or a state changed, the server refuses
 * again with the new list: the window shows that one, marks the rows that are new or changed, and
 * asks again, the press naming the new count. Nothing closes until a list read in the window is
 * the one confirmed.
 *
 * Under the list stand the cards outside it that wait on one of it, linked to block it or put off
 * until it: they come back or are freed when it closes. A list that could not be read leaves the
 * press unavailable and offers to read it again.
 *
 * The write carries its closing summary. The reason is its why and the why of every card
 * it closes.
 */
import { computed, nextTick, ref, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useCancelSummary } from '@/features/work-item-closing/cancelSummary.ts'
import ClosingReport from '@/features/work-item-closing/ClosingReport.vue'

import { vWorkItemTitle } from '@/entities/work-item/components/workItemTitle.ts'
import { dependentCount } from '@/entities/work-item/utils/cancelImpact.ts'
import { writeFailure } from '@/entities/work-item/utils/writeFailure.ts'

import type { CancelList } from '@/shared/api/inputRequestAction.ts'
import { CancelListError } from '@/shared/api/planningApi.ts'
import { cancelWorkItem, fetchCancelPreview } from '@/shared/api/planningClosingApi.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import { failureSentence } from '@/shared/lib/failureWords.ts'
import type { FailureWords } from '@/shared/lib/failureWords.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import { useSessionNames } from '@/shared/lib/sessionNames.ts'
import { standingOf } from '@/shared/lib/standing.ts'
import { overLimit, TEXT_LIMITS } from '@/shared/lib/textLimit.ts'
import { useDialogWrite } from '@/shared/lib/useDialogWrite.ts'
import { useStandingName } from '@/shared/lib/useStateName.ts'
import DialogFrame from '@/shared/ui/DialogFrame.vue'
import FailureAnswer from '@/shared/ui/FailureAnswer.vue'
import SemanticState from '@/shared/ui/SemanticState.vue'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'
import WaitPlace from '@/shared/ui/wait/WaitPlace.vue'

const props = defineProps<{
  item: WorkItem
  open: boolean
  /** The workflow's key of the cancelled state it closes into. */
  state: string
  /** The reason already given, where a cancel asked in place opened the window. */
  given?: string
}>()
const emit = defineEmits<{ close: []; done: [] }>()
const { t } = useI18n()
const { holderName } = useSessionNames()

type Row = CancelList['cancels'][number]
const list = ref<CancelList | null>(null)
/** Each row of the list read before this one, by reference, as its state and holders. */
const before = ref<Map<string, string> | null>(null)
const reading = ref(false)
const {
  acknowledge,
  busy: submitting,
  run,
  unconfirmed,
} = useDialogWrite(() => props.open && props.item.work_item_id)
const busy = computed(() => reading.value || submitting.value)
const readFailed = ref<FailureWords>('')
const failure = ref<FailureWords>('')
const reason = ref('')
const summary = useCancelSummary(
  () => props.item,
  () => reason.value,
)
/** A missing reason is said once the press asked for it, and only while it is still missing. */
const asked = ref(false)
const error = computed(() => {
  if (!asked.value || reason.value.trim()) return failure.value
  return t(
    list.value?.cancels.length
      ? 'workItem.closeActions.cancelGoal.reasonMissing'
      : 'workItem.closeActions.cancelGoal.reasonMissingEmpty',
  )
})
const field = useTemplateRef<{ control: () => HTMLInputElement | null }>('field')
const changedNotice = useTemplateRef<HTMLParagraphElement>('changedNotice')

const said = (row: Row) =>
  JSON.stringify([row.state?.key ?? row.container_state, [...row.holder].sort()])

/** A refusal's list says of no task whether anybody works on it: a row that did not change keeps
 *  what the list before it said. */
function withKnownWork(next: CancelList, last: CancelList): CancelList {
  const known = new Map(last.cancels.map((row) => [row.reference, row]))
  return {
    ...next,
    cancels: next.cancels.map((row) => {
      const was = known.get(row.reference)
      return was && said(was) === said(row) ? { ...row, work: was.work } : row
    }),
  }
}

let readSequence = 0

async function readList() {
  const sequence = ++readSequence
  reading.value = true
  readFailed.value = ''
  try {
    const preview = await fetchCancelPreview(props.item.reference)
    if (sequence === readSequence) list.value = preview
  } catch (error_) {
    if (sequence === readSequence) readFailed.value = writeFailure(error_, t)
  } finally {
    if (sequence === readSequence) reading.value = false
  }
}

async function confirm(current: CancelList, why: string) {
  const sequence = readSequence
  failure.value = ''
  await run(
    () =>
      cancelWorkItem({
        id: props.item.reference,
        state: props.state,
        expectedRevision: props.item.revision,
        cancels: current.list_token,
        reason: why,
        summary: summary.value,
      }),
    () => emit('done'),
    (error_) => {
      if (error_ instanceof CancelListError) {
        before.value = new Map(current.cancels.map((row) => [row.reference, said(row)]))
        list.value = withKnownWork(error_.list, current)
        void nextTick(() => {
          if (sequence === readSequence) placeFocus(changedNotice.value)
        })
      } else failure.value = writeFailure(error_, t)
    },
  )
}

watch(
  [() => props.open, () => props.item.reference],
  ([open]) => {
    readSequence += 1
    reading.value = false
    list.value = null
    before.value = null
    readFailed.value = ''
    failure.value = ''
    asked.value = false
    reason.value = props.given ?? ''
    if (open) void readList()
  },
  { immediate: true },
)

/**
 * What a row's mark says: new to the list, changed since it was read, or nothing, and then the
 * row carries no mark at all.
 */
function change(row: Row): 'new' | 'changed' | undefined {
  const was = before.value?.get(row.reference)
  if (!before.value) return undefined
  if (was === undefined) return 'new'
  return was === said(row) ? undefined : 'changed'
}
const standingName = useStandingName()
const holders = (row: Row) =>
  row.holder.length
    ? t('workItem.closeActions.cancelGoal.holder', {
        holder: row.holder.map((holder) => holderName(holder)).join(', '),
      })
    : t('workItem.closeActions.cancelGoal.nobody')
const waits = (row: CancelList['dependents'][number]) =>
  t(
    row.how === 'deferred'
      ? 'workItem.closeActions.cancelGoal.waitsDeferred'
      : 'workItem.closeActions.cancelGoal.waitsOn',
    { reference: row.waits_on },
  )
const noteId = useId()
const waiting = computed(() =>
  list.value
    ? t('workItem.closeActions.cancelGoal.waiting', { count: dependentCount(list.value) })
    : '',
)
const descriptionId = computed(() => (waiting.value ? noteId : undefined))
const count = computed(() => list.value?.cancels.length ?? 0)
/** A stage's window says «stage» where a goal's says «goal». */
const stage = computed(() => props.item.kind === 'stage')
const title = computed(() =>
  t(`workItem.closeActions.cancelGoal.${stage.value ? 'titleStage' : 'title'}`),
)
const intro = computed(() =>
  t(`workItem.closeActions.cancelGoal.${stage.value ? 'introStage' : 'intro'}`),
)

const emptyLabel = computed(() =>
  t(`workItem.closeActions.cancelGoal.${stage.value ? 'emptyStage' : 'empty'}`),
)
const keepLabel = computed(() =>
  t(`workItem.closeActions.cancelGoal.${stage.value ? 'keepStage' : 'keep'}`),
)
const confirmLabel = computed(() => {
  if (submitting.value) return t('workItem.closeActions.cancelGoal.submitting')
  return count.value
    ? t('workItem.closeActions.cancelGoal.confirm', { n: count.value }, count.value)
    : title.value
})

/** A reason given in the strip before this window stays there; one typed here goes with it. */
const unsaved = computed(() => reason.value.trim() !== (props.given ?? '').trim())

function dismiss() {
  if (!submitting.value) emit('close')
}

function submit() {
  if (busy.value || unconfirmed.value || !list.value) return
  const why = reason.value.trim()
  if (!why || overLimit(reason.value, TEXT_LIMITS.reason)) {
    asked.value = true
    placeFocus(field.value?.control())
    return
  }
  void confirm(list.value, why)
}
</script>

<template>
  <DialogFrame
    :open="open"
    :title="title"
    :context="`${item.reference} · ${item.title}`"
    :close-label="keepLabel"
    :busy="busy"
    :writing="submitting"
    :write-unconfirmed="unconfirmed"
    :error="error"
    :note="waiting"
    :note-id="noteId"
    :unsaved="unsaved"
    steady-scroll
    @acknowledge-write="acknowledge"
    @close="dismiss"
    @submit="submit"
  >
    <p
      v-if="before"
      ref="changedNotice"
      class="cancel-changed"
      role="alert"
      tabindex="-1"
    >
      <VIcon
        class="cancel-changed-glyph"
        name="alert"
        :size="16"
      />
      {{ t('workItem.closeActions.cancelGoal.changed') }}
    </p>
    <WaitPlace
      form="rows"
      :waiting="!list && !readFailed"
      announced
    >
      <div
        v-if="readFailed"
        class="cancel-failed"
      >
        <p class="cancel-note">
          {{ t('workItem.closeActions.cancelGoal.readFailed') }} {{ failureSentence(readFailed) }}
        </p>
        <FailureAnswer :failure="readFailed" />
        <VButton @click="readList">{{ t('platform.actions.retry') }}</VButton>
      </div>
      <template v-if="list">
        <section
          v-if="count"
          class="cancel-part"
        >
          <h3 class="cancel-heading">
            {{ intro }}
          </h3>
          <ul class="cancel-rows">
            <li
              v-for="row in list.cancels"
              :key="row.reference"
              class="cancel-row"
              :data-reference="row.reference"
              :data-change="change(row)"
            >
              <span class="cancel-reference">{{ row.reference }}</span>
              <span
                v-work-item-title="row.title"
                class="cancel-title"
              />
              <span class="cancel-facts">
                <SemanticState
                  dimension="work-item-state"
                  :state="standingOf(row)"
                  :label="standingName(row)"
                />
                <span class="cancel-holder">{{ holders(row) }}</span>
                <span
                  v-if="change(row)"
                  class="cancel-mark"
                  >{{ t(`workItem.closeActions.cancelGoal.${change(row)}Row`) }}</span
                >
              </span>
            </li>
          </ul>
        </section>
        <p
          v-else
          class="cancel-note"
        >
          {{ emptyLabel }}
        </p>
        <section
          v-if="list.dependents.length"
          class="cancel-part"
        >
          <h3 class="cancel-heading">{{ t('workItem.closeActions.cancelGoal.dependents') }}</h3>
          <ul class="cancel-rows">
            <li
              v-for="row in list.dependents"
              :key="`${row.reference}:${row.waits_on}:${row.how}`"
              class="cancel-row"
              :data-reference="row.reference"
            >
              <span class="cancel-reference">{{ row.reference }}</span>
              <span
                v-work-item-title="row.title"
                class="cancel-title"
              />
              <span class="cancel-facts">{{ waits(row) }}</span>
            </li>
          </ul>
        </section>
        <VTextInput
          ref="field"
          v-model="reason"
          class="cancel-reason"
          :label="t('workItem.closeActions.cancelGoal.reason')"
          :rows="2"
          :maxlength="TEXT_LIMITS.reason"
          :disabled="busy"
        />
        <ClosingReport
          :item="item"
          :summary="summary"
        />
      </template>
    </WaitPlace>
    <template #footer="{ leave }">
      <VButton
        :disabled="submitting"
        @click="leave"
        >{{ keepLabel }}</VButton
      >
      <VButton
        variant="danger"
        type="submit"
        :aria-describedby="descriptionId"
        :disabled="busy || unconfirmed || !list"
        >{{ confirmLabel }}</VButton
      >
    </template>
  </DialogFrame>
</template>

<style scoped>
.cancel-part {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
}

.cancel-heading {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.cancel-rows {
  display: grid;
  padding: 0;
  margin: 0;
  list-style: none;
}

/* The number in a column of its own, the title beside it, and under the title where it stands
   and who holds it. */
.cancel-row {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: var(--space-1) var(--space-3);
  padding: var(--space-2) 0 calc(var(--space-2) - var(--space-hair));
  border-bottom: 1px solid var(--color-rule);
  font: var(--font-detail);

  &[data-change] {
    background: var(--color-surface-muted);
  }
}

.cancel-reference {
  color: var(--color-text-muted);
  font-variant-numeric: tabular-nums;
}

.cancel-title {
  min-width: 0;
  overflow-wrap: anywhere;
}

.cancel-facts {
  display: flex;
  flex-wrap: wrap;
  grid-column: 2;
  gap: var(--space-1) var(--space-3);
  align-items: center;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.cancel-mark,
.cancel-changed {
  color: var(--color-warning);
}

.cancel-changed {
  display: flex;
  gap: var(--space-2);
  align-items: flex-start;
  margin: 0;
  font: var(--font-detail);
}

.cancel-changed-glyph {
  flex: none;
}

.cancel-note {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.cancel-failed {
  display: grid;
  gap: var(--space-2);
  justify-items: start;
}
</style>
