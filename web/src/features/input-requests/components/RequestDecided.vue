<script setup lang="ts">
/**
 * What the owner has decided, to be found again: a search over the owner's own answers and,
 * under it, each question that matches, the newest answer first. Every one says whose task it
 * was decided for, with the way to it, and reads as an answered question does (`RequestFold`):
 * what was asked, the answer in force, who gave it and when, and the answers it replaced. A
 * search may have found one by a replaced answer, so with words typed those stand open.
 *
 * A decision is of its own task and space, which head it: it is read here, never applied to
 * another question. What the section is narrowed to narrows this as well.
 *
 * What was found stays while the next words are searched, and the line over it says how many
 * there are. «Show more» brings the next page and leaves focus on its first row.
 */
import { computed, nextTick, ref, useId } from 'vue'
import type { ShallowUnwrapRef } from 'vue'
import { useI18n } from 'vue-i18n'

import RequestFold from '@/features/input-requests/components/RequestFold.vue'
import RequestHeader from '@/features/input-requests/components/RequestHeader.vue'
import type { useDecidedAnswers } from '@/features/input-requests/composables/useDecidedAnswers.ts'
import { requestIdentity } from '@/features/input-requests/utils/requestIdentity.ts'

import type { PlanningTarget } from '@/shared/api/planningTarget.ts'
import { grantFocus } from '@/shared/lib/focusRight.ts'
import { moveFocus } from '@/shared/lib/moveFocus.ts'
import { TEXT_LIMITS } from '@/shared/lib/textLimit.ts'
import DataEmptyState from '@/shared/ui/DataEmptyState.vue'
import { useLoadingPresence } from '@/shared/ui/loadingPresence.ts'
import ResultNotice from '@/shared/ui/ResultNotice.vue'
import SourceCoverageNotes from '@/shared/ui/SourceCoverageNotes.vue'
import VButton from '@/shared/ui/VButton.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'
import WaitBlock from '@/shared/ui/wait/WaitBlock.vue'

const props = defineProps<{ answers: ShallowUnwrapRef<ReturnType<typeof useDecidedAnswers>> }>()
const emit = defineEmits<{ select: [target: PlanningTarget] }>()
const words = defineModel<string>('words', { required: true })
const { t } = useI18n()
const own = useId()
const list = ref<HTMLElement | null>(null)

const { shown: waitShown, held } = useLoadingPresence(
  () => props.answers.loading && !props.answers.read,
)
const rows = computed(() =>
  props.answers.entries.map((entry) => {
    const key = requestIdentity(entry)
    return { entry, key, titleId: `${own}-title-${key}`, outcomeId: `${own}-outcome-${key}` }
  }),
)
const searched = computed(() => props.answers.found !== '')
const none = computed(() => {
  const { failed, read } = props.answers
  if (!read || failed || rows.value.length) return null
  return searched.value
    ? { title: t('requests.hub.decided.nothing'), hint: t('requests.hub.decided.nothingHint') }
    : { title: t('requests.hub.decided.none'), hint: '' }
})
/** Absent once the list is read: a false one is still a state a reader hears. */
const busy = computed(() => props.answers.loading || undefined)
const status = computed(() =>
  rows.value.length ? t('requests.hub.decided.shown', { count: props.answers.total }) : '',
)
async function more() {
  const before = rows.value.length
  const focus = grantFocus()
  await props.answers.more()
  await nextTick()
  const first = list.value?.children[before]
  if (first instanceof HTMLElement) focus.take(() => moveFocus(first))
}
</script>

<template>
  <div class="decided">
    <VTextInput
      v-model="words"
      type="search"
      autocomplete="off"
      :label="t('requests.hub.decided.search')"
      :hint="t('requests.hub.decided.hint')"
      :maxlength="TEXT_LIMITS.decision"
      :spellcheck="false"
    />
    <ResultNotice
      v-if="answers.failed"
      class="decided-status"
      @retry="answers.refresh"
      >{{ t('requests.hub.decided.failed') }}</ResultNotice
    >
    <p
      v-else
      class="decided-status"
      role="status"
    >
      {{ status }}
    </p>
    <SourceCoverageNotes :coverage="answers.coverage" />
    <WaitBlock
      v-if="held"
      form="rows"
      :shown="waitShown"
      announced
    />
    <DataEmptyState
      v-else-if="none"
      :title="none.title"
      :description="none.hint"
      compact
    />
    <ul
      v-if="rows.length"
      ref="list"
      class="decided-list"
      :aria-busy="busy"
      :aria-label="t('requests.hub.decided.list')"
    >
      <li
        v-for="{ entry, key, outcomeId, titleId } in rows"
        :key="key"
        class="decided-row focus-landing"
        tabindex="-1"
        :aria-labelledby="titleId"
        :data-decided="entry.request.reference"
      >
        <RequestHeader
          :entry="entry"
          :title-id="titleId"
          saved
          @select="emit('select', $event)"
        />
        <RequestFold
          unsent=""
          :outcome-id="outcomeId"
          :request="entry.request"
          :target="entry.target"
          :history-open="searched"
          :unsent-chosen="[]"
          standalone
        />
      </li>
    </ul>
    <VButton
      v-if="answers.left"
      class="decided-more"
      :aria-disabled="busy"
      reach
      @click="more"
      >{{ t('requests.hub.decided.more', { n: answers.left }) }}</VButton
    >
  </div>
</template>

<style scoped>
/* One column of reading, in the middle of the head over it. */
.decided {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-3);
  min-width: 0;
}

.decided-status {
  min-block-size: 1lh;
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.decided-list {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-3);
  min-width: 0;
  padding: 0;
  margin: 0;
  list-style: none;
}

.decided-row {
  --request-sheet-inset: var(--space-3);

  display: grid;
  gap: var(--space-3);
  min-width: 0;
  padding: calc(var(--request-sheet-inset));
  background: var(--color-surface-sheet);
  border-radius: var(--radius-card);
}

.decided-more {
  justify-self: start;
}
</style>
