<script setup lang="ts">
import { computed, onScopeDispose, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useTimeoutFn } from '@vueuse/core'

import { useDraftSource } from '@/widgets/work-item-inspector/utils/useDraftGuard.ts'

import { vWorkItemTitle } from '@/entities/work-item/components/workItemTitle.ts'
import { isSymmetricLink } from '@/entities/work-item/utils/linkDirection.ts'
import { writeFailure } from '@/entities/work-item/utils/writeFailure.ts'

import { createWorkItem, linkWorkItems } from '@/shared/api/planningApi.ts'
import { LINK_KINDS } from '@/shared/api/planningModel.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import { searchPlanningWorkItems } from '@/shared/api/planningSearchApi.ts'
import type { PlanningSearchResult } from '@/shared/api/planningSearchApi.ts'
import { failureSentence } from '@/shared/lib/failureWords.ts'
import type { FailureWords } from '@/shared/lib/failureWords.ts'
import { useSessionNames } from '@/shared/lib/sessionNames.ts'
import { overLimit, TEXT_LIMITS } from '@/shared/lib/textLimit.ts'
import { referencedTitleRuns } from '@/shared/lib/titleRuns.ts'
import { explicitlyRefused } from '@/shared/lib/useDialogWrite.ts'
import { usePlanningIntent } from '@/shared/lib/usePlanningIntent.ts'
import { useStandingName } from '@/shared/lib/useStateName.ts'
import ChoiceSelect from '@/shared/ui/ChoiceSelect.vue'
import DataEmptyState from '@/shared/ui/DataEmptyState.vue'
import DialogFrame from '@/shared/ui/DialogFrame.vue'
import FailureAnswer from '@/shared/ui/FailureAnswer.vue'
import { useLoadingPresence } from '@/shared/ui/loadingPresence.ts'
import ResultNotice from '@/shared/ui/ResultNotice.vue'
import VButton from '@/shared/ui/VButton.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'
import WaitBlock from '@/shared/ui/wait/WaitBlock.vue'

const props = defineProps<{
  initialDirection: WorkItem['links'][number]['direction']
  initialKind: WorkItem['links'][number]['kind']
  item: WorkItem
  open: boolean
  writable: boolean
}>()
const emit = defineEmits<{ changed: []; close: []; open: [reference: string] }>()
const { t } = useI18n()
const { holderName } = useSessionNames()
const standingName = useStandingName()
const kind = ref(props.initialKind)
const direction = ref(props.initialDirection)
const mode = ref('existing')
const query = ref('')
const title = ref('')
const selectedId = ref('')
const results = ref<PlanningSearchResult[]>([])
const searching = ref(false)
const busy = ref(false)
const error = ref<FailureWords>('')
const searchError = ref<FailureWords>('')
const created = ref<WorkItem | null>(null)
const found = ref(false)
const linkUnknown = ref(false)
const creation = usePlanningIntent(() => props.item.work_item_id, createWorkItem)
// Leaving this card discards the only safe way to finish the original request.
useDraftSource('relatedCreation', () => Boolean(creation.token('')))
useDraftSource('relatedLink', () => created.value !== null)
let generation = 0
function resetDraft() {
  kind.value = props.initialKind
  direction.value = props.initialDirection
  mode.value = 'existing'
  created.value = null
  title.value = ''
  query.value = ''
  selectedId.value = ''
  error.value = ''
  found.value = false
  linkUnknown.value = false
}
watch(
  () => props.item.work_item_id,
  () => {
    generation++
    resetDraft()
    busy.value = false
  },
  { flush: 'sync' },
)
onScopeDispose(() => {
  generation++
})
const kindOptions = computed(() =>
  LINK_KINDS.map((value) => ({ value, label: t(`workItem.link.${value}`) })),
)
const directionOptions = computed(() =>
  ['outgoing', 'incoming'].map((value) => ({ value, label: t(`workItem.related.${value}`) })),
)
const modeOptions = computed(() =>
  ['existing', 'new'].map((value) => ({ value, label: t(`workItem.related.${value}`) })),
)
const eligible = computed(() =>
  results.value.filter(
    (candidate) =>
      candidate.work_item_id !== props.item.work_item_id &&
      candidate.planning_space_id === props.item.planning_space_id &&
      !props.item.links.some(
        (link) =>
          link.work_item_id === candidate.work_item_id &&
          link.kind === kind.value &&
          (isSymmetricLink(link.kind) || link.direction === direction.value),
      ),
  ),
)
const selected = computed(() =>
  eligible.value.find((candidate) => candidate.work_item_id === selectedId.value),
)
const titled = computed(
  () => Boolean(title.value.trim()) && !overLimit(title.value.trim(), TEXT_LIMITS.title),
)
const ready = computed(
  () =>
    props.writable &&
    !busy.value &&
    creation.status() !== 'changed' &&
    Boolean(created.value || (mode.value === 'new' ? titled.value : selected.value)),
)
/** Whether there are words to search by; more of them than the server takes ask nothing. */
const searchable = (text: string) =>
  Boolean(text.trim()) && !overLimit(text.trim(), TEXT_LIMITS.query)
const hasQuery = computed(() => searchable(query.value))
const submitLabel = computed(() => {
  if (creation.status()) return creation.label()
  if (found.value) return t('workItem.linkAdd')
  if (created.value && !busy.value) return t('workItem.related.retryLink')
  if (mode.value === 'new') return t('workItem.related.createLink')
  return t('workItem.linkAdd')
})
const recovering = computed(() => Boolean(creation.status()))
const creationError = computed(() => creation.message() || error.value)
const createdNote = computed(() => {
  const outcome = linkUnknown.value ? 'workItem.related.uncertain' : 'workItem.related.partial'
  const linking = busy.value ? 'workItem.related.linking' : outcome
  return t(found.value ? 'workItem.related.found' : linking, {
    reference: created.value?.reference,
  })
})
const frozen = computed(
  () => busy.value || Boolean(created.value || creation.status()) || !props.writable,
)
/**
 * The search said as every wait is (`loadingPresence`): nothing for one that answers
 * quickly, the pause before the request included, and once said, long enough to be read,
 * with its results held back meanwhile.
 */
const { shown: searchShown, held: searchHeld } = useLoadingPresence(() => searching.value)

/** A search that failed is asked again by a press, not by typing its words anew. */
const attempt = ref(0)
watch(
  [query, mode, () => props.open, () => props.item.work_item_id, attempt],
  ([text, currentMode, open, identity], previous, cleanup) => {
    searching.value = false
    if (!open) return
    results.value = []
    if (text !== previous[0] || currentMode !== previous[1] || identity !== previous[3]) {
      selectedId.value = ''
    }
    searchError.value = ''
    if (currentMode !== 'existing' || !searchable(text)) return
    const controller = new AbortController()
    let current = true
    searching.value = true
    // Invalidate results and abort immediately. Only the next read waits for typing to stop.
    const { stop } = useTimeoutFn(() => {
      void searchPlanningWorkItems(text.trim(), props.item.planning_space_id, controller.signal)
        .then((items) => {
          if (current) results.value = items
        })
        .catch((error_: unknown) => {
          if (current) searchError.value = writeFailure(error_, t)
        })
        .finally(() => {
          if (current) searching.value = false
        })
    }, 250)
    cleanup(() => {
      current = false
      stop()
      controller.abort()
    })
  },
)

/** Finding a saved task is a read. Adding its link takes a separate confirmation. */
async function createForLink(here: number) {
  const checking = creation.checking()
  const item = await creation.submit({
    space: props.item.planning_space_id,
    title: title.value.trim(),
  })
  if (here !== generation) return false
  created.value = item
  found.value = checking
  emit('changed')
  return !checking
}

function explainFailure(reason: unknown) {
  linkUnknown.value = Boolean(created.value) && !explicitlyRefused(reason)
  if (!linkUnknown.value) error.value = writeFailure(reason, t)
}

async function submit() {
  if (!ready.value) return
  const here = generation
  const sourceId = props.item.work_item_id
  const relationKind = kind.value
  const incoming = !isSymmetricLink(relationKind) && direction.value === 'incoming'
  busy.value = true
  error.value = ''
  try {
    if (mode.value === 'new' && !created.value && !(await createForLink(here))) return
    const otherId = created.value?.work_item_id ?? selected.value?.work_item_id
    if (!otherId || !props.writable || !props.open) {
      // A hidden card stopped before linking. Nothing refused the link.
      found.value = Boolean(created.value)
      return
    }
    found.value = false
    linkUnknown.value = false
    await linkWorkItems({
      id: incoming ? otherId : sourceId,
      other: incoming ? sourceId : otherId,
      kind: relationKind,
    })
    if (here !== generation) return
    resetDraft()
    emit('changed')
    emit('close')
  } catch (error_) {
    if (here === generation) explainFailure(error_)
  } finally {
    if (here === generation) busy.value = false
  }
}

function editTask() {
  creation.edit()
  error.value = ''
}

function close() {
  if (!busy.value) emit('close')
}
</script>

<template>
  <DialogFrame
    :open="open"
    :title="t('workItem.related.pickerTitle')"
    :context="referencedTitleRuns(item.reference, item.title)"
    :close-label="t('drawer.close')"
    :busy="busy"
    :error="creationError"
    @close="close"
    @submit="submit"
  >
    <div class="relation-options">
      <ChoiceSelect
        v-model="kind"
        :options="kindOptions"
        :label="t('workItem.related.relation')"
        :disabled="frozen"
      />
      <ChoiceSelect
        v-if="!isSymmetricLink(kind)"
        v-model="direction"
        :options="directionOptions"
        :label="t('workItem.related.direction')"
        :disabled="frozen"
      />
    </div>
    <ChoiceSelect
      v-model="mode"
      :options="modeOptions"
      :label="t('workItem.related.mode')"
      :disabled="frozen"
    />
    <template v-if="created">
      <p
        class="picker-note"
        role="status"
      >
        {{ createdNote }}
      </p>
      <VButton
        v-if="!busy"
        @click="emit('open', created.reference)"
        >{{ t('workItem.related.openCreated', { reference: created.reference }) }}</VButton
      >
    </template>
    <VTextInput
      v-else-if="mode === 'new'"
      v-model="title"
      :label="t('workItem.related.title')"
      :maxlength="TEXT_LIMITS.title"
      :disabled="frozen"
      wraps
    />
    <template v-else>
      <VTextInput
        v-model="query"
        autocomplete="off"
        :label="t('workItem.related.search')"
        :hint="t('workItem.related.searchHint')"
        :maxlength="TEXT_LIMITS.query"
        :disabled="busy || !writable"
      />
      <WaitBlock
        v-if="searchHeld"
        form="rows"
        :shown="searchShown"
        announced
      />
      <ResultNotice
        v-else-if="searchError"
        class="picker-error"
        role="alert"
        @retry="attempt += 1"
        >{{ failureSentence(searchError) }}</ResultNotice
      >
      <FailureAnswer
        v-if="searchError"
        :failure="searchError"
      />
      <DataEmptyState
        v-else-if="hasQuery && !eligible.length"
        :title="t('workItem.related.noResults')"
        inline
      />
      <ul
        v-if="eligible.length && !searchHeld"
        class="picker-results"
      >
        <li
          v-for="candidate in eligible"
          :key="candidate.work_item_id"
        >
          <label class="picker-result">
            <input
              v-model="selectedId"
              type="radio"
              name="related-task"
              :value="candidate.work_item_id"
              :disabled="busy || !writable"
            />
            <span class="result-copy">
              <span class="result-title"
                >{{ candidate.reference }} · <span v-work-item-title="candidate.title"
              /></span>
              <span class="result-meta"
                >{{ standingName(candidate)
                }}<template v-if="candidate.claim_ref">
                  · {{ holderName(candidate.claim_ref) }}</template
                ></span
              >
            </span>
          </label>
        </li>
      </ul>
    </template>
    <template #footer>
      <VButton
        :disabled="busy"
        @click="close"
        >{{ t('workItem.cancel') }}</VButton
      >
      <VButton
        type="submit"
        variant="primary"
        :disabled="!ready"
        >{{ submitLabel }}</VButton
      >
      <VButton
        v-if="recovering"
        :disabled="busy"
        @click="editTask"
      >
        {{ t('workItem.intent.edit') }}
      </VButton>
    </template>
  </DialogFrame>
</template>

<style scoped>
.relation-options {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
}

.picker-note,
.picker-error {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.picker-error {
  color: var(--color-danger);
}

.picker-results {
  display: grid;
  gap: var(--space-2);
  padding: 0;
  margin: 0;
  list-style: none;
}

.picker-result {
  display: flex;
  gap: var(--space-3);
  align-items: center;
  min-height: var(--size-control-target);
  cursor: pointer;
}

.result-copy {
  display: grid;
  gap: var(--space-1);
  min-width: 0;
}

.result-title {
  color: var(--color-text);
  font: var(--font-reading);
  overflow-wrap: anywhere;
}

.result-meta {
  color: var(--color-text-muted);
  font: var(--font-detail);
}
</style>
