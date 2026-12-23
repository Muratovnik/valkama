<script setup lang="ts">
/**
 * Accepting what the agent recommends in several blocks of questions at once.
 *
 * It chooses for the person only on their press, and sends only on a second one. The first opens
 * in place the list of what would go, a line per question: its task's number, its title, and what
 * would be chosen in it, the agent's recommendation filled over what the person had already
 * chosen there (`recommendedAnswers`). A question its recommendation does not answer is not in
 * the list, and the list says how many are not. Accept N sends them: each question is filled, so
 * what it holds is what went, and written by its own record, so the record says how it ended. A
 * question that went folds where it stands; one that did not keeps what was filled, with the
 * reason in its foot. Focus stays here meanwhile and comes, after, to the line that says how many
 * went. While they are out the list stays as it was sent: filled, those questions recommend
 * nothing more, and a list read again from them emptied under the press that sent it.
 */
import { computed, nextTick, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import RequestRecommendation from '@/features/input-requests/components/RequestRecommendation.vue'
import type { Outcome } from '@/features/input-requests/composables/useRequestWrites.ts'
import { recommendedAnswers } from '@/features/input-requests/utils/questionRecord.ts'
import type {
  QuestionRecord,
  RecommendedAnswer,
} from '@/features/input-requests/utils/questionRecord.ts'
import { requestIdentity } from '@/features/input-requests/utils/requestIdentity.ts'
import type { RequestDraft } from '@/features/input-requests/utils/validateAnswers.ts'

import { grantFocus } from '@/shared/lib/focusRight.ts'
import { moveFocus } from '@/shared/lib/moveFocus.ts'
import type { MenuEntry } from '@/shared/ui/menuEntries.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  records: readonly QuestionRecord[]
  scope: string
  /** What each question's form holds now. */
  draftOf: (record: QuestionRecord) => RequestDraft
  held: (record: QuestionRecord) => boolean
  /** Fills one question as given and writes it through its record. */
  send: (answer: RecommendedAnswer) => Promise<Outcome>
}>()
const { t } = useI18n()
const titleId = useId()
const title = ref<HTMLElement | null>(null)
const reviewed = ref<string | null>(null)
const changed = ref(false)
let trigger: HTMLElement | null = null
/** What Accept N sent, held while its writes are out. */
const sending = ref<readonly RecommendedAnswer[] | null>(null)
const result = ref<{ sent: number; total: number } | null>(null)
const resultLine = ref<HTMLElement | null>(null)
const split = computed(() => recommendedAnswers(props.records, props.draftOf))
const listed = computed(() => sending.value ?? split.value.ready)
const available = computed(() => props.records.length > 1 && listed.value.length > 0)
const entries = computed<MenuEntry[]>(() =>
  available.value
    ? [
        {
          kind: 'action',
          key: 'recommendations',
          label: t('requests.record.acceptAll'),
          disabled: Boolean(sending.value),
          opens: true,
          select: review,
        },
      ]
    : [],
)
const busyMark = computed(() => (sending.value ? true : undefined))
const resultText = computed(() => {
  if (changed.value) return t('requests.record.changed')
  if (!result.value) return ''
  const { sent, total } = result.value
  return sent === total
    ? t('requests.record.sent', { sent, total })
    : t('requests.record.sentPart', { sent, total, failed: total - sent })
})
/** The question as the list names it: its task's number and its title. */
const nameOf = ({ record }: RecommendedAnswer) =>
  `${record.entry.request.reference} · ${record.entry.request.title}`
const blocked = computed(
  () =>
    !sending.value &&
    reviewed.value !== null &&
    listed.value.some(({ record }) => props.held(record)),
)

// A poll may replace the records while the preview is open. An unchanged read
// keeps it, but a new question, a revised request or a different draft needs
// a fresh review. Never expand the set behind an existing confirmation.
const contents = computed(() =>
  JSON.stringify(
    split.value.ready.map(({ record, draft, picked }) => [
      requestIdentity(record.entry),
      record.entry.request,
      picked,
      draft,
    ]),
  ),
)
watch(
  () => props.scope,
  () => {
    if (sending.value) return
    reviewed.value = null
    result.value = null
    changed.value = false
  },
)
watch(
  () =>
    reviewed.value === null || sending.value ? null : ([available.value, contents.value] as const),
  (current) => {
    if (current === null || (current[0] && current[1] === reviewed.value)) return
    reviewed.value = null
    changed.value = available.value
  },
)
async function review() {
  if (!available.value || sending.value) return
  trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null
  result.value = null
  changed.value = false
  reviewed.value = contents.value
  await nextTick()
  moveFocus(title.value)
}
function close() {
  if (sending.value) return
  reviewed.value = null
  moveFocus(trigger)
}
async function accept() {
  const { ready } = split.value
  if (sending.value || blocked.value || !available.value || reviewed.value !== contents.value)
    return
  const focus = grantFocus()
  sending.value = ready
  const outcomes = await Promise.all(ready.map((answer) => props.send(answer)))
  reviewed.value = null
  sending.value = null
  result.value = {
    sent: outcomes.filter((outcome) => outcome === 'sent').length,
    total: ready.length,
  }
  await nextTick()
  focus.take(() => moveFocus(resultLine.value))
}
defineExpose({ entries })
</script>

<template>
  <div
    v-if="reviewed !== null || changed || result"
    class="request-recommended"
  >
    <p
      v-if="result || changed"
      ref="resultLine"
      class="request-recommended-result focus-landing"
      role="status"
      tabindex="-1"
    >
      {{ resultText }}
    </p>
    <div
      v-if="reviewed !== null"
      role="region"
      class="request-recommended-list"
      :aria-labelledby="titleId"
    >
      <div class="request-recommended-line">
        <h3
          :id="titleId"
          ref="title"
          class="request-recommended-title focus-landing"
          tabindex="-1"
        >
          {{ t('requests.record.reviewTitle') }}
        </h3>
        <VButton
          v-tooltip.name="t('requests.record.closeReview')"
          variant="ghost"
          size="compact"
          :aria-label="t('requests.record.closeReview')"
          :disabled="Boolean(sending)"
          icon
          @click="close"
          ><VIcon name="close"
        /></VButton>
      </div>
      <ul class="request-recommended-items">
        <li
          v-for="answer in listed"
          :key="requestIdentity(answer.record.entry)"
          class="request-recommended-item"
        >
          <span class="request-recommended-name">{{ nameOf(answer) }}</span>
          <RequestRecommendation :answer="answer" />
        </li>
      </ul>
      <p
        v-if="split.rest.length"
        class="request-recommended-left"
      >
        {{ t('requests.record.left', { n: split.rest.length }) }}
      </p>
      <span
        v-if="blocked"
        role="status"
        >{{ t('requests.record.held') }}</span
      >
      <VButton
        v-if="listed.length"
        class="request-recommended-confirm"
        variant="primary"
        :disabled="blocked"
        :aria-disabled="busyMark"
        @click="accept"
        >{{ t('requests.record.acceptN', { n: listed.length }) }}</VButton
      >
    </div>
  </div>
</template>

<style scoped>
.request-recommended {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
}

.request-recommended-line {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: var(--space-2);
  justify-self: stretch;
  align-items: center;
  min-width: 0;
}

.request-recommended-title {
  margin: 0;
  font: var(--font-label);
}

.request-recommended-result,
.request-recommended-left {
  min-width: 0;
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.request-recommended-list {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-3);
  min-width: 0;
  padding: var(--space-3);
  background: var(--color-surface-sheet);
  border-radius: var(--radius-card);
}

.request-recommended-items {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
  padding: 0;
  margin: 0;
  list-style: none;
}

.request-recommended-item {
  display: grid;
  gap: var(--space-half);
  min-width: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}

.request-recommended-confirm {
  justify-self: end;
}

.request-recommended-name {
  color: var(--color-text);
}
</style>
