<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { vWorkItemTitle } from '@/entities/work-item/components/workItemTitle.ts'
import { useLabelError } from '@/entities/work-item/composables/useLabelError.ts'

import { fetchWorkItem, planningRefusal, updateReviewedField } from '@/shared/api/planningApi.ts'
import { PRIORITIES } from '@/shared/api/planningModel.ts'
import type { WorkItemBrief } from '@/shared/api/planningModel.ts'
import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import ChoiceSelect from '@/shared/ui/ChoiceSelect.vue'
import DialogFrame from '@/shared/ui/DialogFrame.vue'
import SegmentedControl from '@/shared/ui/SegmentedControl.vue'
import VButton from '@/shared/ui/VButton.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'

const props = defineProps<{ items: readonly SelectableItem[]; space: PlanningSpaceRef }>()
const emit = defineEmits<{ changed: []; close: [] }>()
const { locale, t } = useI18n()
type Field = 'priority' | 'add_label' | 'remove_label'
type Outcome = 'ready' | 'saved' | 'unchanged' | 'failed'
type BulkItem = Pick<
  WorkItemBrief,
  'work_item_id' | 'planning_space_id' | 'title' | 'reference' | 'revision' | 'priority' | 'labels'
>
type SelectableItem = BulkItem & { other_space?: { key: string } | null }
type Entry = { item: BulkItem; message: string; outcome: Outcome }
const field = ref<Field>('add_label')
const label = ref('')
const priority = ref<string>('medium')
const filter = ref('')
const PAGE_SIZE = 50
const limit = ref(PAGE_SIZE)
const picked = ref(new Map<string, BulkItem>())
const rows = ref<Entry[]>([])
const applied = ref(false)
const busy = ref(false)
let anchor = ''
let present = true
watch(filter, () => {
  limit.value = PAGE_SIZE
  anchor = ''
})
onBeforeUnmount(() => {
  present = false
})

const fields = computed(() =>
  (['add_label', 'remove_label', 'priority'] as const).map((value) => ({
    value,
    label: t(`workItem.bulk.${value}`),
  })),
)
const priorities = computed(() =>
  PRIORITIES.map((value) => ({ value, label: t(`priority.${value}`) })),
)
const value = computed(() => (field.value === 'priority' ? priority.value : label.value.trim()))
const labelError = useLabelError()
const issue = computed(() => (field.value === 'priority' ? '' : labelError(value.value)))
const candidates = computed(() => {
  const q = filter.value.trim().toLocaleLowerCase(locale.value)
  return props.items.filter(
    (item) =>
      !item.other_space &&
      item.reference.split('-')[0] === props.space.space_key &&
      `${item.reference} ${item.title}`.toLocaleLowerCase(locale.value).includes(q),
  )
})
const shown = computed(() => candidates.value.slice(0, limit.value))
const nextPage = computed(() => Math.min(PAGE_SIZE, candidates.value.length - shown.value.length))
const showing = computed(() =>
  candidates.value.length
    ? t('workItem.bulk.showing', { shown: shown.value.length, total: candidates.value.length })
    : t('finder.empty'),
)
const selected = computed(() =>
  props.items.flatMap((item) => {
    const snapshot = picked.value.get(item.work_item_id)
    return snapshot ? [snapshot] : []
  }),
)
function mark(item: SelectableItem, checked: boolean) {
  if (checked && !picked.value.has(item.work_item_id)) picked.value.set(item.work_item_id, item)
  if (!checked) picked.value.delete(item.work_item_id)
}
function select(item: SelectableItem, event: MouseEvent) {
  const checked = (event.currentTarget as HTMLInputElement).checked
  const from = shown.value.findIndex((other) => other.work_item_id === anchor)
  const to = shown.value.findIndex((other) => other.work_item_id === item.work_item_id)
  if (event.shiftKey && from >= 0) {
    for (const other of shown.value.slice(Math.min(from, to), Math.max(from, to) + 1))
      mark(other, checked)
  } else mark(item, checked)
  anchor = item.work_item_id
}

function preview() {
  if (!value.value || issue.value || !selected.value.length) return
  rows.value = selected.value.map((item) => ({ item, outcome: 'ready', message: '' }))
}
function afterLabels(item: BulkItem) {
  return field.value === 'add_label'
    ? [...new Set([...item.labels, value.value])]
    : item.labels.filter((one) => one !== value.value)
}
function values(item: BulkItem) {
  return field.value === 'priority'
    ? [t(`priority.${item.priority}`), t(`priority.${value.value}`)]
    : [item.labels, afterLabels(item)].map(
        (labels) => labels.join(', ') || t('workItem.bulk.noLabels'),
      )
}
function unchanged(item: BulkItem) {
  return field.value === 'priority'
    ? item.priority === value.value
    : item.labels.includes(value.value) === (field.value === 'add_label')
}
function explain(error: unknown) {
  const refusal = planningRefusal(error)
  if (refusal?.code === 'revision_conflict') return t('workItem.bulk.conflict')
  if (refusal?.code === 'field_changes_state') return t('workItem.bulk.rule')
  return refusal?.message || t('workItem.bulk.failed')
}
async function run(entries: Entry[]) {
  if (busy.value || !present) return
  busy.value = true
  applied.value = true
  let changed = false
  try {
    for (const row of entries) {
      if (!present) break
      if (row.outcome !== 'ready') continue
      try {
        const answer = await updateReviewedField(
          row.item.work_item_id,
          row.item.revision,
          field.value,
          value.value,
        )
        row.outcome = answer.revision === row.item.revision ? 'unchanged' : 'saved'
        if (row.outcome === 'saved') changed = true
      } catch (error) {
        row.outcome = 'failed'
        row.message = explain(error)
      }
    }
  } finally {
    busy.value = false
    if (changed && present) emit('changed')
  }
}

/** A retry has its own preview. Reading a newer revision never sends a write. */
async function refresh(row: Entry) {
  if (busy.value || row.outcome !== 'failed') return
  busy.value = true
  try {
    const current = await fetchWorkItem(row.item.reference, props.space)
    if (!present) return
    if (
      current.work_item_id !== row.item.work_item_id ||
      current.planning_space_id !== row.item.planning_space_id
    ) {
      row.message = t('workItem.bulk.unavailable')
      return
    }
    row.item = current
    row.message = ''
    row.outcome = unchanged(current) ? 'unchanged' : 'ready'
  } catch (error) {
    row.message = explain(error)
  } finally {
    busy.value = false
  }
}
function markMatches() {
  for (const item of candidates.value) mark(item, true)
}
function clearPicked() {
  picked.value.clear()
  anchor = ''
}
const isPicked = (item: SelectableItem) => picked.value.has(item.work_item_id)
const fieldValue = computed(() =>
  field.value === 'priority' ? t(`priority.${value.value}`) : value.value,
)
const changeText = (item: BulkItem) => values(item).join(' → ')
</script>

<template>
  <DialogFrame
    :open="true"
    :busy="busy"
    :title="t('workItem.bulk.title')"
    :close-label="t('workItem.cancel')"
    @close="!busy && emit('close')"
  >
    <div class="bulk-fields">
      <template v-if="!rows.length">
        <SegmentedControl
          v-model="field"
          :options="fields"
          :label="t('workItem.bulk.field')"
          wrap
        />
        <ChoiceSelect
          v-if="field === 'priority'"
          v-model="priority"
          :label="t('workItem.priority')"
          :options="priorities"
        />
        <VTextInput
          v-else
          v-model="label"
          :label="t('workItem.bulk.label')"
          :error="issue"
        />
        <VTextInput
          v-model="filter"
          :label="t('workItem.bulk.filter')"
          :maxlength="200"
        />
        <p
          class="bulk-count"
          role="status"
        >
          {{ showing }} · {{ t('workItem.bulk.selected', { count: selected.length }) }}
        </p>
        <div class="bulk-tools">
          <VButton
            size="compact"
            :disabled="!candidates.length"
            @click="markMatches"
            >{{ t('workItem.bulk.selectMatches', { count: candidates.length }) }}</VButton
          >
          <VButton
            v-if="selected.length"
            size="compact"
            @click="clearPicked"
            >{{ t('workItem.bulk.clear') }}</VButton
          >
          <VButton
            v-if="nextPage"
            size="compact"
            @click="limit += nextPage"
            >{{ t('workItem.bulk.more', { count: nextPage }) }}</VButton
          >
        </div>
        <ul class="bulk-rows">
          <li
            v-for="item in shown"
            :key="item.work_item_id"
          >
            <label class="bulk-check">
              <input
                type="checkbox"
                :checked="isPicked(item)"
                @click="select(item, $event)"
              />
              <span
                ><strong>{{ item.reference }}</strong> <span v-work-item-title="item.title"
              /></span>
            </label>
          </li>
        </ul>
      </template>
      <template v-else>
        <strong>{{ t(`workItem.bulk.${field}`) }} · {{ fieldValue }}</strong>
        <ul class="bulk-rows">
          <li
            v-for="row in rows"
            :key="row.item.work_item_id"
            class="bulk-preview"
          >
            <span
              ><strong>{{ row.item.reference }}</strong> <span v-work-item-title="row.item.title"
            /></span>
            <span class="bulk-values">{{ changeText(row.item) }}</span>
            <span
              v-if="applied"
              role="status"
              >{{ row.message || t(`workItem.bulk.${row.outcome}`) }}</span
            >
            <VButton
              v-if="row.outcome === 'failed'"
              size="compact"
              :disabled="busy"
              @click="refresh(row)"
              >{{ t('workItem.bulk.reread') }}</VButton
            >
            <VButton
              v-if="applied && !busy && row.outcome === 'ready'"
              size="compact"
              @click="run([row])"
              >{{ t('workItem.bulk.retry') }}</VButton
            >
          </li>
        </ul>
      </template>
    </div>
    <template #footer>
      <VButton
        v-if="rows.length && !applied"
        @click="rows = []"
        >{{ t('workItem.bulk.back') }}</VButton
      >
      <VButton
        v-else
        :disabled="busy"
        @click="emit('close')"
        >{{ t('drawer.close') }}</VButton
      >
      <VButton
        v-if="!rows.length"
        variant="primary"
        :disabled="!value || Boolean(issue) || !selected.length"
        @click="preview"
        >{{ t('workItem.bulk.preview', { count: selected.length }) }}</VButton
      >
      <VButton
        v-else-if="!applied"
        variant="primary"
        @click="run(rows)"
        >{{ t('workItem.bulk.apply', { count: rows.length }) }}</VButton
      >
    </template>
  </DialogFrame>
</template>

<style scoped>
.bulk-fields,
.bulk-rows,
.bulk-preview {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
  overflow-wrap: anywhere;
}

.bulk-rows {
  padding: 0;
  margin: 0;
  list-style: none;
}

.bulk-tools,
.bulk-check {
  display: flex;
  gap: var(--space-2);
  align-items: baseline;
}

.bulk-tools {
  flex-wrap: wrap;
}

.bulk-check {
  cursor: pointer;
}

.bulk-preview {
  justify-items: start;
  padding-block-start: var(--space-2);
}

.bulk-count {
  margin: 0;
}

.bulk-count,
.bulk-values {
  color: var(--color-text-muted);
  font: var(--font-detail);
}
</style>
