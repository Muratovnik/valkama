<script setup lang="ts">
/**
 * A review once answered: one line of how its points were decided, «Accepted 14 · put off 1 ·
 * rejected 1 · own option 1 · undecided 1», and the points that were not simply accepted by
 * name, because they are what anyone reading it after looks for.
 *
 * Every row stands behind «Show all 18 rows», folded at first: a review answered whole runs to
 * thousands of pixels and would push the discussion under it out of reach. Opened, each point
 * says its verdict in a word, its own variant and its comment, and what stood under it shows
 * the chosen options first, as any answered field does (`RequestFieldAnswer`). A
 * question with only a few verdicts and no group shows its rows open, as a plain one does.
 */
import { computed, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import RequestFieldAnswer from '@/features/input-requests/components/RequestFieldAnswer.vue'
import {
  childrenOf,
  isReview,
  runOf,
  sections,
  shortName,
} from '@/features/input-requests/utils/reviewForm.ts'
import { isShown } from '@/features/input-requests/utils/validateAnswers.ts'

import type { InputRequestEntry, InputRequestField } from '@/shared/api/inputRequestModel.ts'
import { plainText } from '@/shared/lib/richText.ts'
import RichText from '@/shared/ui/RichText.vue'
import VButton from '@/shared/ui/VButton.vue'

const props = defineProps<{ request: InputRequestEntry['request'] }>()
const { t } = useI18n()
const rowsId = useId()

type Outcome = 'accept' | 'later' | 'own' | 'reject' | 'undecided'
const ORDER: readonly Outcome[] = ['accept', 'later', 'reject', 'own', 'undecided']

const answers = computed(() => props.request.answers ?? {})
const own = computed(() => props.request.own ?? {})
const notes = computed(() => props.request.field_notes ?? {})
/** A point's outcome: its word, its own variant in place of one, or neither. */
function outcomeOf(field: InputRequestField): Outcome {
  const value = answers.value[field.id]
  if (value === 'accept' || value === 'later' || value === 'reject') return value
  return own.value[field.id] ? 'own' : 'undecided'
}
const verdicts = computed(() =>
  props.request.fields.filter((field) => field.type === 'verdict' && isShown(field, answers.value)),
)
const byOutcome = computed(() => {
  const groups = new Map<Outcome, InputRequestField[]>(ORDER.map((outcome) => [outcome, []]))
  for (const field of verdicts.value) groups.get(outcomeOf(field))?.push(field)
  return groups
})
const counts = computed(() => {
  const parts = ORDER.flatMap((outcome) => {
    const n = byOutcome.value.get(outcome)?.length ?? 0
    return n ? [t(`requests.review.count.${outcome}`, { n })] : []
  })
  const [first = '', ...rest] = parts
  return { first: `${first.charAt(0).toLocaleUpperCase()}${first.slice(1)}`, rest }
})
/** What was not simply accepted, by name, in the order of the counts. */
const named = computed(() =>
  ORDER.slice(1)
    .flatMap((outcome) => {
      const fields = byOutcome.value.get(outcome) ?? []
      const names = fields.map((field) => plainText(shortName(field))).join(', ')
      return fields.length ? [t(`requests.review.named.${outcome}`, { names })] : []
    })
    .join(' '),
)

const folds = computed(() => isReview(props.request.fields))
const open = ref(false)
const shown = computed(() => !folds.value || open.value)
const triage = computed(() => props.request.purpose === 'triage')
const isFindings = (field: InputRequestField) => triage.value && field.id === 'items'
const groups = computed(() => {
  if (!triage.value) return sections(props.request.fields)
  const items = answers.value['items']
  return sections(
    props.request.fields.map((field) => {
      if (field.id === 'answer') return { ...field, label: t('requests.groupDecision') }
      if (field.id !== 'items') return field
      return {
        ...field,
        label: t('requests.groupScope', { n: Array.isArray(items) ? items.length : 0 }),
        options: field.options.map((option) => ({ ...option, recommended: false })),
      }
    }),
  )
})
const rowCount = computed(() => groups.value.reduce((sum, group) => sum + group.fields.length, 0))
const toggleLabel = computed(() =>
  open.value
    ? t('requests.review.hideRows')
    : t('requests.review.showRows', { n: rowCount.value }, rowCount.value),
)
function shownChild(child: InputRequestField) {
  if (!isShown(child, answers.value)) return false
  if (!triage.value || child.id !== 'cancels') return true
  return Boolean(answers.value[child.id] || own.value[child.id] || notes.value[child.id])
}
const rowsOf = (field: InputRequestField) => [
  field,
  ...childrenOf(props.request.fields, field.id).filter((child) => shownChild(child)),
]
const ownOf = (field: InputRequestField) => own.value[field.id] ?? ''
const noteOf = (field: InputRequestField) => notes.value[field.id] ?? ''
function wordOf(field: InputRequestField) {
  const outcome = outcomeOf(field)
  if (outcome === 'own') return t('requests.ownVariant')
  return outcome === 'undecided'
    ? t('requests.review.undecided')
    : t(`requests.review.said.${outcome}`)
}
</script>

<template>
  <div class="request-summary">
    <p
      v-if="verdicts.length"
      class="request-summary-counts"
    >
      <span class="request-summary-lead">{{ counts.first }}</span>
      <template
        v-for="part in counts.rest"
        :key="part"
      >
        · {{ part }}</template
      >
    </p>
    <p
      v-if="named"
      class="request-summary-named"
    >
      {{ named }}
    </p>
    <VButton
      v-if="folds"
      class="request-summary-toggle"
      variant="text"
      size="inline"
      :aria-controls="rowsId"
      :aria-expanded="open"
      flush
      @click="open = !open"
      >{{ toggleLabel }}</VButton
    >
    <div
      v-if="shown"
      :id="rowsId"
      class="request-summary-rows"
    >
      <section
        v-for="section in groups"
        :key="runOf(section)"
        class="request-summary-group"
      >
        <p
          v-if="section.group"
          class="request-summary-heading"
        >
          {{ section.group }}
        </p>
        <div
          v-for="root in section.fields"
          :key="root.id"
          class="request-summary-entry"
        >
          <template
            v-for="field in rowsOf(root)"
            :key="field.id"
          >
            <div
              v-if="field.type === 'verdict'"
              class="request-summary-point"
              :class="{ 'request-summary-under': field.under }"
            >
              <RichText
                class="request-summary-label"
                :source="field.label"
                inline
              />
              <span class="request-summary-word">{{ wordOf(field) }}</span>
              <RichText
                v-if="ownOf(field)"
                class="request-summary-quote"
                :source="ownOf(field)"
              />
              <blockquote
                v-if="noteOf(field)"
                class="request-summary-quote"
                :aria-label="t('requests.fieldNote')"
              >
                <RichText :source="noteOf(field)" />
              </blockquote>
            </div>
            <RequestFieldAnswer
              v-else
              :class="{ 'request-summary-under': field.under }"
              :bare-text="false"
              :findings="isFindings(field)"
              :field="field"
              :note="notes[field.id]"
              :own="own[field.id]"
              :results="request.option_results?.[field.id]"
              :value="answers[field.id]"
            />
          </template>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.request-summary {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
}

.request-summary-counts {
  margin: 0;
  font: var(--font-editor);
  overflow-wrap: anywhere;
}

.request-summary-lead {
  font-weight: 600;
}

.request-summary-named {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}

/* Reading, not acting: bare, its words where the summary's start. */
.request-summary-toggle {
  justify-self: start;
}

/* The rows read by levels, each step narrower than the one holding it: a group 24px from the
   next, a point 12px from a point and from its group's heading, a way under a point 8px from it,
   a way's options 4px from its label, a point's word 2px from its label. One 12px gap for the
   first three made a group's heading one more row of the group above and a way float between
   two points. */
.request-summary-rows {
  display: grid;
  gap: var(--space-6);
  min-width: 0;
}

.request-summary-group {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
}

/* A point with what its answer opened, or a field with none under it: one entry of the group. */
.request-summary-entry {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
}

.request-summary-heading {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-field-label);
}

.request-summary-point {
  display: grid;
  gap: var(--space-half);
  min-width: 0;
}

.request-summary-label {
  font: var(--font-strong);
}

.request-summary-word,
.request-summary-quote {
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.request-summary-quote {
  padding-inline-start: var(--space-2);
  margin: 0;
}

/* What a point's answer opened stands under it, set in as an answer to it. */
.request-summary-under {
  margin-inline-start: var(--space-set-in);
}
</style>
