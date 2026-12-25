<script setup lang="ts">
/**
 * The knowledge this item points at, and a way to point it at more.
 *
 * Two halves that answer to different owners. The attached pointers are
 * Valkama's own record — a ref on the work item — and survive a provider being
 * down, which is why the label is kept beside the id. They stand here and nowhere
 * else on the card. The search half belongs
 * to whichever provider answers for this project, and the buttons it offers are
 * exactly the capabilities that provider declared: a Markdown folder can be
 * searched and read and cannot be written, and a view that rendered a save
 * button anyway would be pretending it was a different kind of source.
 *
 * Nothing here copies content. A snippet is what matched, not the record: a
 * product that keeps a second copy of somebody's knowledge holds a stale one,
 * and the moment the two disagree the copy is the one nobody distrusts.
 *
 * A search disables its field and its button while it waits, and the browser drops focus from
 * a control disabled under it: searched with Enter, the reader was left on the page. What had
 * focus takes it back once the answer is in (`useFocusThroughWait`).
 */
import { computed, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import AttachedRefs from '@/widgets/work-item-inspector/components/AttachedRefs.vue'
import CardSection from '@/widgets/work-item-inspector/components/CardSection.vue'
import {
  memorySourceGap,
  useMemorySource,
} from '@/widgets/work-item-inspector/utils/memorySource.ts'

import { writeFailure } from '@/entities/work-item/utils/writeFailure.ts'

import { searchMemory } from '@/shared/api/memoryApi.ts'
import type { MemoryResult, MemorySearch } from '@/shared/api/memoryApi.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'
import { failureSentence } from '@/shared/lib/failureWords.ts'
import type { FailureWords } from '@/shared/lib/failureWords.ts'
import { overLimit } from '@/shared/lib/textLimit.ts'
import { useFocusThroughWait } from '@/shared/lib/useFocusThroughWait.ts'
import DataEmptyState from '@/shared/ui/DataEmptyState.vue'
import FailureAnswer from '@/shared/ui/FailureAnswer.vue'
import ScreenLink from '@/shared/ui/ScreenLink.vue'
import SectionHeader from '@/shared/ui/SectionHeader.vue'
import VButton from '@/shared/ui/VButton.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'
import WaitPlace from '@/shared/ui/wait/WaitPlace.vue'

const props = defineProps<{
  item: WorkItem
  /** Empty where no project answers for this item: its space has none. */
  projectId: string
  writable: boolean
  saving?: boolean
}>()

const emit = defineEmits<{
  attach: [value: { label: string; value: string }]
}>()

const { t } = useI18n()

/** The longest search, in code points. */
const LONGEST_QUERY = 120
const query = ref('')
const busy = ref(false)
// A search is busy only while the result for this query is pending.
const busyMark = computed(() => busy.value || undefined)
const form = ref<HTMLFormElement | null>(null)
useFocusThroughWait(
  () => form.value,
  () => busy.value,
)
const failure = ref<FailureWords>('')
const answer = shallowRef<MemorySearch | null>(null)
const sourceEmpty = computed(
  () =>
    answer.value?.health === 'ready' &&
    answer.value.reason?.code === 'source_empty' &&
    !answer.value.truncated &&
    !answer.value.results.length,
)
const results = computed(() => answer.value?.results ?? [])
const {
  failed: sourceFailed,
  load: loadSource,
  loading: sourceLoading,
  located,
} = useMemorySource(() => props.projectId)
/**
 * Why search cannot answer for this project, in one line, or nothing when it can. The last
 * search knows best; before one, the project's listing does. A project the listing does not
 * name is one Valkama has not registered.
 */
const sourceGap = computed(() => {
  if (sourceLoading.value || !props.projectId) return ''
  if (answer.value) {
    const { health, reason } = answer.value
    return health === 'ready' ? '' : memorySourceGap(t, reason?.code)
  }
  if (sourceFailed.value) return ''
  if (!located.value) return memorySourceGap(t, 'project_unregistered')
  return located.value.health === 'ready' ? '' : memorySourceGap(t, located.value.reason?.code)
})
/** Diagnostics checks every project's knowledge folder and says how to repair it. */
const diagnostics = computed(() =>
  serializePlatformRoute({
    module_id: 'settings',
    scope: { kind: 'global' },
    state: { section: 'diagnostics' },
  }),
)
const source = computed(() => answer.value ?? located.value)
const unsupported = computed(
  () => source.value?.health === 'ready' && !source.value.capabilities.includes('memory.search'),
)

let generation = 0
function clearMatches() {
  generation++
  answer.value = null
  busy.value = false
  failure.value = ''
}
watch(() => query.value.trim(), clearMatches)
watch([() => props.projectId, () => props.item.work_item_id], () => {
  clearMatches()
  query.value = ''
})

/** What is already attached, which is the record rather than the search. */
const attached = computed(() => props.item.refs.filter((entry) => entry.kind === 'memory'))

const attachedIds = computed(() => new Set(attached.value.map((entry) => entry.value)))
const alreadyAttached = (entry: MemoryResult) => attachedIds.value.has(entry.external_id)
const attachLabel = (entry: MemoryResult) =>
  t(alreadyAttached(entry) ? 'memory.attached' : 'memory.attach')
const searchable = computed(
  () =>
    Boolean(props.projectId && query.value.trim()) &&
    !overLimit(query.value.trim(), LONGEST_QUERY) &&
    !unsupported.value,
)

/** The field says whose documents it searches, and that it searches documents and no records. */
const searchLabel = computed(() =>
  t('memory.search', { project: located.value?.title || props.projectId }),
)

/** Only what the provider said it can do; nothing is offered on assumption. */
const canOpen = computed(() => answer.value?.capabilities.includes('memory.open'))

async function search() {
  if (!searchable.value || busy.value) return
  clearMatches()
  busy.value = true
  const current = generation
  try {
    const response = await searchMemory(props.projectId, query.value.trim())
    if (current === generation) answer.value = response
  } catch (error) {
    if (current !== generation) return
    failure.value = writeFailure(error, t)
  } finally {
    if (current === generation) busy.value = false
  }
}
</script>

<template>
  <section class="memory">
    <CardSection
      v-if="attached.length"
      name="memory"
      :title="t('memory.attachments')"
      :count="attached.length"
    >
      <AttachedRefs :refs="attached" />
    </CardSection>
    <DataEmptyState
      v-else
      :title="t('memory.none')"
      inline
    />

    <DataEmptyState
      v-if="writable && !projectId"
      :title="t('memory.noProject')"
      inline
    />
    <template v-else-if="writable">
      <DataEmptyState
        v-if="sourceFailed && !answer"
        class="memory-source"
        :title="t('memory.sourceFailed')"
        inline
      >
        <template #action>
          <VButton
            size="inline"
            variant="ghost"
            @click="loadSource()"
            >{{ t('memory.sourceRetry') }}</VButton
          >
        </template>
      </DataEmptyState>
      <DataEmptyState
        v-else-if="sourceGap"
        class="memory-source"
        :title="sourceGap"
        inline
      >
        <template #action>
          <ScreenLink :href="diagnostics">{{ t('memory.openDiagnostics') }}</ScreenLink>
        </template>
      </DataEmptyState>
      <DataEmptyState
        v-else-if="unsupported"
        class="memory-source"
        :title="t('memory.unsupported')"
        inline
      />
      <DataEmptyState
        v-if="sourceEmpty"
        :title="t('memory.sourceEmpty')"
        inline
      >
        <template #action>
          <VButton
            variant="ghost"
            size="inline"
            @click="search"
            >{{ t('platform.actions.retry') }}</VButton
          >
        </template>
      </DataEmptyState>
      <form
        v-else
        ref="form"
        class="memory-form"
        :aria-busy="busyMark"
        @submit.prevent="search"
      >
        <VTextInput
          v-model="query"
          :label="searchLabel"
          :maxlength="LONGEST_QUERY"
          :disabled="busy || unsupported"
        />
        <VButton
          type="submit"
          :disabled="!searchable || busy"
        >
          {{ t('memory.searchAction') }}
        </VButton>
      </form>

      <WaitPlace
        form="rows"
        :waiting="busy"
        announced
      >
        <p
          v-if="failure"
          class="memory-error"
          role="alert"
        >
          {{ failureSentence(failure) }}
        </p>
        <FailureAnswer
          v-if="failure"
          :failure="failure"
        />

        <SectionHeader
          v-if="results.length"
          :title="t('memory.matches')"
          :count="results.length"
        />
        <p
          v-if="answer?.truncated"
          class="quiet"
          role="status"
        >
          {{ t('memory.limit') }}
        </p>
        <ul
          v-if="results.length"
          class="memory-results"
        >
          <li
            v-for="entry in results"
            :key="entry.external_id"
            class="memory-result"
          >
            <span class="memory-label">{{ entry.label || entry.external_id }}</span>
            <span
              v-if="entry.label && entry.label !== entry.external_id"
              class="memory-meta"
              >{{ entry.external_id }}</span
            >
            <span
              v-if="entry.snippet"
              class="memory-snippet"
              >{{ entry.snippet }}</span
            >
            <VButton
              :disabled="saving || !canOpen || alreadyAttached(entry)"
              @click="emit('attach', { value: entry.external_id, label: entry.label })"
            >
              {{ attachLabel(entry) }}
            </VButton>
          </li>
        </ul>
        <DataEmptyState
          v-else-if="
            answer?.health === 'ready' && !unsupported && !answer.truncated && !sourceEmpty
          "
          :title="t('memory.noResults')"
          inline
        />
      </WaitPlace>
    </template>
  </section>
</template>

<style scoped>
.memory {
  display: grid;
  gap: var(--space-heading-content);
}

.quiet {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.memory-error {
  margin: 0;
  color: var(--color-danger);
  font: var(--font-detail);
}

.memory-results {
  display: grid;
  gap: var(--space-3);
  padding: 0;
  margin: 0;
  list-style: none;
}

.memory-result {
  display: grid;
  gap: var(--space-label-value);
  min-width: 0;
}

.memory-label {
  color: var(--color-text);
  font: var(--font-line);
  overflow-wrap: anywhere;
}

.memory-snippet {
  color: var(--color-text-tertiary);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}

.memory-meta {
  color: var(--color-text-tertiary);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}

/* The button lines up with the field's control. */
.memory-form {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: var(--space-label-value) var(--space-2);
  align-items: end;
  margin-top: var(--space-heading-content);
}
</style>
