<script setup lang="ts">
/**
 * A question answered row by row, the whole of it in the thread where it was asked: its points
 * in their groups (`RequestGroup`), each answered with a verdict (`RequestVerdictRow`), and what
 * a point's answer opens hanging from it while the point is open, read only until the answer
 * holds. Which points stand open is held here, as a field holds which of its options do
 * (`useFolds`), so that a refusal can open the point it is in.
 *
 * Its head counts what is decided and fills every point still undecided with what the agent
 * recommends, at one press. That press chooses for the person only where they had not, sends
 * nothing and is undone by hand; focus stays on it, and what it did is said once. While any of
 * the form is in view the head stays at the top of the panel that scrolls it, as the card's
 * foot stays at the bottom, so the count and Send are in sight on a form of twenty-five fields.
 * Neither may cover what has focus: the card moves what it would cover clear of them.
 *
 * Every other field is the one a plain question has (`RequestField`).
 */
import { computed, nextTick, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import RequestGroup from '@/features/input-requests/components/RequestGroup.vue'
import RequestReviewRow from '@/features/input-requests/components/RequestReviewRow.vue'
import { useFolds } from '@/features/input-requests/composables/useFolds.ts'
import {
  childrenOf,
  fillRecommended,
  runOf,
  sections,
  shortName,
  shownVerdicts,
  undecidedVerdicts,
} from '@/features/input-requests/utils/reviewForm.ts'
import type { RequestDraft } from '@/features/input-requests/utils/validateAnswers.ts'

import type { InputRequestField } from '@/shared/api/inputRequestModel.ts'
import { plainText } from '@/shared/lib/richText.ts'
import type MarkdownEditor from '@/shared/ui/MarkdownEditor.vue'
import VButton from '@/shared/ui/VButton.vue'

type EditorSuggest = InstanceType<typeof MarkdownEditor>['$props']['suggest']

const props = withDefaults(
  defineProps<{
    disabled: boolean
    draft: RequestDraft
    fields: readonly InputRequestField[]
    promptId: string
    refused: readonly string[]
    suggest?: EditorSuggest
  }>(),
  { suggest: undefined },
)
const emit = defineEmits<{ edit: [draft: RequestDraft]; submit: [] }>()
const preview = defineModel<boolean>('preview', { default: false })
const { t } = useI18n()

/** The few undecided points named in the head; past this many the count says enough. */
const NAMED = 3
const groups = computed(() => sections(props.fields))
const verdicts = computed(() => shownVerdicts(props.fields, props.draft.answers))
const undecided = computed(() => undecidedVerdicts(props.fields, props.draft))
const decidedLine = computed(() => {
  const total = verdicts.value.length
  const count = t('requests.review.decided', { done: total - undecided.value.length, total })
  const names = undecided.value.map((field) => plainText(shortName(field)))
  return names.length && names.length <= NAMED
    ? `${count} · ${t('requests.review.undecidedNames', { names: names.join(', ') })}`
    : count
})
const recommends = computed(() => props.fields.some((field) => field.recommended))
const announced = ref('')
function fill() {
  const { draft, filled } = fillRecommended(props.fields, props.draft)
  announced.value = filled
    ? t('requests.review.filled', { n: filled }, filled)
    : t('requests.review.nothingToFill')
  if (filled) emit('edit', draft)
}

const closed = ref<ReadonlySet<string>>(new Set())
const isOpen = (run: string) => !closed.value.has(run)
function setOpen(run: string, open: boolean) {
  const next = new Set(closed.value)
  if (open) next.delete(run)
  else next.add(run)
  closed.value = next
}
/** A group's points and what stands under them, for its count. */
function groupCount(fields: readonly InputRequestField[]) {
  const shown = shownVerdicts(
    fields.flatMap((field) => [field, ...childrenOf(props.fields, field.id)]),
    props.draft.answers,
  )
  const open = undecidedVerdicts(shown, props.draft).length
  return { decided: shown.length - open, total: shown.length }
}
const points = useFolds()
const controls = new Map<string, { takeFocus: () => void }>()
function register(id: string, control: { takeFocus: () => void } | null) {
  if (control) controls.set(id, control)
  else controls.delete(id)
}
/** Takes focus to one field, opening its group first, and its point where it hangs from one. */
async function focusField(id: string) {
  const field = props.fields.find((candidate) => candidate.id === id)
  const parent = props.fields.find((candidate) => candidate.id === field?.under?.field)
  const top = parent ?? field
  const section = groups.value.find((run) => run.fields.some(({ id: shown }) => shown === top?.id))
  if (section) setOpen(runOf(section), true)
  if (parent?.type === 'verdict') points.show(parent.id)
  preview.value = false
  await nextTick()
  controls.get(id)?.takeFocus()
}
defineExpose({ focusField, undecided: computed(() => undecided.value.length) })
</script>

<template>
  <div class="request-review">
    <div
      v-if="verdicts.length"
      class="request-review-head"
      data-stuck-edge="start"
    >
      <p class="request-review-count">{{ decidedLine }}</p>
      <VButton
        v-if="recommends"
        class="request-review-fill"
        size="compact"
        :disabled="disabled"
        @click="fill"
        >{{ t('requests.review.fill') }}</VButton
      >
      <p
        class="visually-hidden"
        role="status"
      >
        {{ announced }}
      </p>
    </div>
    <RequestGroup
      v-for="section in groups"
      :key="runOf(section)"
      v-bind="groupCount(section.fields)"
      :open="isOpen(runOf(section))"
      :title="section.group"
      @update:open="setOpen(runOf(section), $event)"
    >
      <RequestReviewRow
        v-for="field in section.fields"
        :key="field.id"
        v-model:preview="preview"
        v-bind="props"
        :field="field"
        :points="points"
        :register="register"
        @edit="emit('edit', $event)"
        @submit="emit('submit')"
      />
    </RequestGroup>
  </div>
</template>

<style scoped>
.request-review {
  display: grid;
  gap: var(--space-4);
  min-width: 0;
}

/* At the top of the panel that scrolls the form, under whatever the panel keeps there
   (`--size-stuck-top`), on the question's own ground so what passes under it is covered. */
.request-review-head {
  position: sticky;
  inset-block-start: var(--size-stuck-top, 0);
  z-index: 1;
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-3);
  justify-content: space-between;
  align-items: center;
  min-width: 0;
  padding-block: var(--space-2);
  margin-block: calc(-1 * var(--space-2));
  background: var(--color-surface-sheet);

  /* A forced palette clears that ground, and with it the edge of what stays put. */
  @media (forced-colors: active) {
    outline: 1px solid CanvasText;
  }
}

.request-review-count {
  min-width: 0;
  margin: 0;
  font: var(--font-strong);
}
</style>
