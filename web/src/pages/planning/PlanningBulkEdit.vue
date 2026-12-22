<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useVisibleCheckboxes } from '@/widgets/work-item-views/composables/useTileSelection.ts'

import { vWorkItemTitle } from '@/entities/work-item/components/workItemTitle.ts'
import { useLabelError } from '@/entities/work-item/composables/useLabelError.ts'
import type { WorkFilter } from '@/entities/work-item/utils/workFilter.ts'

import { fetchWorkItem, planningRefusal, updateReviewedField } from '@/shared/api/planningApi.ts'
import { MAX_LABELS, PRIORITIES } from '@/shared/api/planningModel.ts'
import type { WorkItemBrief } from '@/shared/api/planningModel.ts'
import { sameSpace } from '@/shared/api/platformPlanningRefs.ts'
import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import { focusOnNothing } from '@/shared/lib/focusRight.ts'
import { moveFocus } from '@/shared/lib/moveFocus.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import { holdsTerm, termOf } from '@/shared/lib/textFold.ts'
import { useMoreRows } from '@/shared/lib/useMoreRows.ts'
import ChoiceSelect from '@/shared/ui/ChoiceSelect.vue'
import DialogFrame from '@/shared/ui/DialogFrame.vue'
import SegmentedControl from '@/shared/ui/SegmentedControl.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'

const props = defineProps<{
  items: readonly SelectableItem[]
  space: PlanningSpaceRef
  boardFilter?: WorkFilter
  matches?: number
  panelOpen?: boolean
}>()
const emit = defineEmits<{ changed: []; close: [] }>()
const { t } = useI18n()
type Field = 'priority' | 'add_label' | 'remove_label'
type Outcome =
  | 'stale'
  | 'full'
  | 'ready'
  | 'retry'
  | 'saving'
  | 'saved'
  | 'unchanged'
  | 'failed'
  | 'restored'
  | 'restoreFailed'
  | 'changed'
type BulkItem = Pick<
  WorkItemBrief,
  'work_item_id' | 'planning_space_id' | 'title' | 'reference' | 'revision' | 'priority' | 'labels'
>
type SelectableItem = BulkItem & { open: boolean } & { other_space?: { key: string } | null }
type Entry = { item: BulkItem; message: string; outcome: Outcome; savedRevision?: number }
const choosing = ref(true)
const stepHeading = ref<HTMLElement>()
const field = ref<Field>('add_label')
const label = ref('')
const priority = ref<string>('medium')
const filter = ref('')
const PAGE_SIZE = 50
const picked = ref(new Map<string, BulkItem>())
const resetByFilter = ref(false)
const rows = ref<Entry[]>([])
watch([choosing, () => rows.value.length > 0], () => placeFocus(stepHeading.value), {
  flush: 'post',
})
const applied = ref(false)
const busy = ref(false)
const remaining = computed(() => rows.value.filter((row) => row.outcome === 'ready'))
const pausing = ref(false)
const running = ref(false)
let anchor = ''
let present = true
// The frame can restore a disabled button, but Apply and Pause leave the dialog altogether.
const pause = useTemplateRef<InstanceType<typeof VButton>>('pause')
const resume = useTemplateRef<InstanceType<typeof VButton>>('resume')
const done = useTemplateRef<InstanceType<typeof VButton>>('done')
watch(
  running,
  (saving) => {
    if (!present || !focusOnNothing()) return
    const next = saving ? pause.value : (resume.value ?? done.value)
    moveFocus(next?.$el as HTMLElement | undefined)
  },
  { flush: 'post' },
)
watch(
  () => props.space,
  (space, previous) => {
    if (!sameSpace(space, previous)) {
      present = false
      emit('close')
    }
  },
)
watch(filter, () => {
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
const restoreLabel = computed(() =>
  t(field.value === 'priority' ? 'workItem.head.undoPriority' : 'workItem.head.undoLabels'),
)
const labelError = useLabelError()
const issue = computed(() => (field.value === 'priority' ? '' : labelError(value.value)))
const candidates = computed(() => {
  const term = termOf(filter.value)
  return props.items.filter(
    (item) =>
      !item.other_space &&
      item.reference.split('-')[0] === props.space.space_key &&
      holdsTerm(`${item.reference} ${item.title}`, term),
  )
})
const available = computed(() => new Map(candidates.value.map((item) => [item.work_item_id, item])))
/** What one press selects: open work. Closed work is taken only by the press that names it. */
const openOnly = (items: readonly SelectableItem[]) => items.filter((item) => item.open)
const openCandidates = computed(() => openOnly(candidates.value))
const hasClosed = computed(() => openCandidates.value.length < candidates.value.length)
const { visible, track } = useVisibleCheckboxes()
const onScreen = computed(() =>
  Array.from(visible).flatMap((node) => available.value.get(node.value) ?? []),
)
const openOnScreen = computed(() => openOnly(onScreen.value))
const tileSelection = {
  available: (id: string) => available.value.has(id),
  checked: (id: string) => picked.value.has(id),
  mark(id: string, checked: boolean) {
    const item = available.value.get(id)
    if (item && choosing.value) mark(item, checked)
  },
  track,
}
const selectingOnBoard = computed(() => Boolean(props.boardFilter && choosing.value))
const actionTitle = computed(() =>
  props.boardFilter ? t(`workItem.bulk.${field.value}`) : t('workItem.bulk.field'),
)

watch(
  () => JSON.stringify(props.boardFilter),
  () => {
    if (!props.boardFilter || applied.value || !picked.value.size) return
    clearPicked()
    resetByFilter.value = true
    editSelection()
  },
)
function chooseField(next: Field) {
  if (!selected.value.length) return
  field.value = next
  choosing.value = false
}
function closeDialog() {
  if (busy.value) return
  if (props.boardFilter && !applied.value) editSelection()
  else emit('close')
}
const { page: shown, nextPage, revealMore } = useMoreRows(candidates, PAGE_SIZE, [filter])
const openShown = computed(() => openOnly(shown.value))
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
const hidden = computed(() => {
  const drawn = props.boardFilter ? onScreen.value : shown.value
  return selected.value.length - drawn.filter((item) => isPicked(item)).length
})
function clearHidden() {
  const visible = new Set(shown.value.map((item) => item.work_item_id))
  for (const id of picked.value.keys()) if (!visible.has(id)) picked.value.delete(id)
  anchor = ''
}
function replaceSelection(items: readonly SelectableItem[]) {
  clearPicked()
  for (const item of items) mark(item, true)
}
function mark(item: SelectableItem, checked: boolean) {
  resetByFilter.value = false
  if (checked && !picked.value.has(item.work_item_id))
    picked.value.set(item.work_item_id, { ...item, labels: [...item.labels] })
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

function editSelection() {
  choosing.value = true
  rows.value = []
}
const revisions = computed(
  () => new Map(props.items.map((item) => [item.work_item_id, item.revision])),
)
function stale(item: BulkItem) {
  const revision = revisions.value.get(item.work_item_id)
  return revision === undefined || revision > item.revision
}
function review(item: BulkItem): Outcome {
  if (stale(item)) return 'stale'
  if (unchanged(item)) return 'unchanged'
  if (field.value === 'add_label' && item.labels.length >= MAX_LABELS) return 'full'
  return applied.value ? 'retry' : 'ready'
}
watch(revisions, () => {
  for (const row of rows.value) {
    if (['full', 'ready', 'retry', 'unchanged'].includes(row.outcome) && stale(row.item)) {
      row.outcome = 'stale'
      row.message = ''
    }
  }
})
function preview() {
  if (!value.value || issue.value || !selected.value.length) return
  rows.value = selected.value.map((item) => ({
    item,
    outcome: review(item),
    message: '',
  }))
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
        (labels) =>
          labels.map((label) => JSON.stringify(label)).join(', ') || t('workItem.bulk.noLabels'),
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
async function run(retry?: Entry) {
  if (busy.value || !present) return
  busy.value = true
  applied.value = true
  running.value = !retry
  pausing.value = false
  let changed = false
  try {
    for (const row of retry ? [retry] : remaining.value) {
      if (!present || pausing.value) break
      if (row.outcome === 'stale') continue
      row.message = ''
      row.outcome = 'saving'
      try {
        const answer = await updateReviewedField(
          row.item.work_item_id,
          row.item.revision,
          field.value,
          value.value,
        )
        if (answer.revision === row.item.revision) {
          row.outcome = 'unchanged'
          continue
        }
        changed = true
        if (answer.revision !== row.item.revision + 1 || !unchanged(answer)) {
          row.outcome = 'failed'
          row.message = t('workItem.bulk.failed')
          continue
        }
        row.outcome = 'saved'
        row.savedRevision = answer.revision
      } catch (error) {
        row.outcome = 'failed'
        row.message = explain(error)
      }
    }
  } finally {
    busy.value = false
    running.value = false
    if (changed && present) emit('changed')
  }
}

async function restore(row: Entry) {
  if (!present || busy.value || row.outcome !== 'saved' || row.savedRevision === undefined) return
  busy.value = true
  const inverse = {
    add_label: 'remove_label',
    remove_label: 'add_label',
    priority: 'priority',
  } as const
  try {
    const restored = await updateReviewedField(
      row.item.work_item_id,
      row.savedRevision,
      inverse[field.value],
      field.value === 'priority' ? row.item.priority : value.value,
    )
    if (
      restored.revision !== row.savedRevision + 1 ||
      (field.value === 'priority' ? restored.priority !== row.item.priority : unchanged(restored))
    ) {
      row.outcome = 'restoreFailed'
      row.message = t('workItem.bulk.failed')
      return
    }
    row.outcome = 'restored'
    row.message = t('workItem.bulk.restored', { value: values(restored)[0] })
    if (present) emit('changed')
  } catch (error) {
    row.outcome = 'restoreFailed'
    row.message =
      planningRefusal(error)?.code === 'revision_conflict'
        ? t('workItem.head.undoConflict')
        : t('workItem.bulk.restoreFailed', { reason: explain(error) })
  } finally {
    busy.value = false
  }
}

/** A retry has its own preview. Reading a newer revision never sends a write. */
async function refresh(row: Entry) {
  if (busy.value) return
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
    if (row.outcome === 'restoreFailed') {
      if (current.revision === row.savedRevision && unchanged(current)) {
        row.outcome = 'saved'
        row.message = ''
      } else {
        row.outcome = 'changed'
        row.message = t('workItem.bulk.changed', { value: values(current)[0] })
        emit('changed')
      }
      return
    }
    row.item = current
    row.message = ''
    row.outcome = review(current)
    if (row.outcome === 'retry') row.message = t('workItem.bulk.ready')
  } catch (error) {
    row.message = explain(error)
  } finally {
    busy.value = false
  }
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
defineExpose({ tileSelection, selectingOnBoard })
</script>

<template>
  <section
    v-if="boardFilter"
    class="board-actions"
    :aria-label="t('workItem.bulk.title')"
    :inert="panelOpen"
  >
    <div class="board-summary">
      <p
        class="board-count"
        role="status"
      >
        <strong>{{ t('workItem.bulk.selected', { count: selected.length }) }}</strong>
        · {{ t('workItem.bulk.offscreen', { count: hidden }) }}
        <template v-if="matches !== candidates.length">
          · {{ t('workItem.bulk.editable', { count: candidates.length, total: matches }) }}
        </template>
        <template v-if="resetByFilter"> · {{ t('workItem.bulk.reset') }}</template>
      </p>
      <VButton
        v-tooltip.name="t('workItem.bulk.exit')"
        size="compact"
        variant="ghost"
        :aria-label="t('workItem.bulk.exit')"
        icon
        @click="emit('close')"
        ><VIcon name="close"
      /></VButton>
    </div>
    <div class="board-tools">
      <VButton
        class="board-tool"
        size="compact"
        :disabled="!openOnScreen.length"
        @click="replaceSelection(openOnScreen)"
        >{{ t('workItem.bulk.screen', { count: openOnScreen.length }) }}</VButton
      >
      <VButton
        class="board-tool"
        size="compact"
        :disabled="!openCandidates.length"
        @click="replaceSelection(openCandidates)"
        >{{ t('workItem.bulk.all', { count: openCandidates.length }) }}</VButton
      >
      <VButton
        v-if="hasClosed"
        class="board-tool"
        size="compact"
        variant="text"
        @click="replaceSelection(candidates)"
        >{{ t('workItem.bulk.allClosed', { count: candidates.length }) }}</VButton
      >
      <VButton
        class="board-tool"
        size="compact"
        variant="text"
        :disabled="!selected.length"
        @click="clearPicked"
        >{{ t('workItem.bulk.clear') }}</VButton
      >
    </div>
    <div class="board-tools">
      <VButton
        v-for="action in fields"
        :key="action.value"
        class="board-tool"
        size="compact"
        :disabled="!selected.length"
        @click="chooseField(action.value)"
        >{{ action.label }}</VButton
      >
    </div>
  </section>
  <DialogFrame
    v-if="!selectingOnBoard"
    :open="true"
    :busy="busy"
    :title="t('workItem.bulk.title')"
    :close-label="t('workItem.cancel')"
    @close="closeDialog"
  >
    <div class="bulk-fields">
      <strong
        ref="stepHeading"
        tabindex="-1"
      >
        <template v-if="choosing">{{ t('workItem.bulk.choose') }}</template>
        <template v-else-if="!rows.length">{{ actionTitle }}</template>
        <template v-else>{{ t(`workItem.bulk.${field}`) }} · {{ fieldValue }}</template>
      </strong>
      <template v-if="choosing">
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
          <template v-if="hidden"> · {{ t('workItem.bulk.hidden', { count: hidden }) }}</template>
        </p>
        <div class="bulk-tools">
          <VButton
            v-if="nextPage > 0"
            size="compact"
            :disabled="!openShown.length"
            @click="replaceSelection(openShown)"
            >{{ t('workItem.bulk.selectShown', { count: openShown.length }) }}</VButton
          >
          <VButton
            size="compact"
            :disabled="!openCandidates.length"
            @click="replaceSelection(openCandidates)"
            >{{ t('workItem.bulk.selectMatches', { count: openCandidates.length }) }}</VButton
          >
          <VButton
            v-if="hasClosed"
            size="compact"
            @click="replaceSelection(candidates)"
            >{{ t('workItem.bulk.selectClosed', { count: candidates.length }) }}</VButton
          >
          <VButton
            v-if="hidden"
            size="compact"
            @click="clearHidden"
            >{{ t('workItem.bulk.clearHidden', { count: hidden }) }}</VButton
          >
          <VButton
            v-if="selected.length"
            size="compact"
            @click="clearPicked"
            >{{ t('workItem.bulk.clear') }}</VButton
          >
          <VButton
            v-if="nextPage > 0"
            size="compact"
            @click="revealMore(nextPage)"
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
      <template v-else-if="!rows.length">
        <SegmentedControl
          v-if="!boardFilter"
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
        <p class="bulk-count">{{ t('workItem.bulk.selected', { count: selected.length }) }}</p>
        <ul
          v-if="!boardFilter"
          class="bulk-rows"
        >
          <li
            v-for="item in selected"
            :key="item.work_item_id"
          >
            <strong>{{ item.reference }}</strong> <span v-work-item-title="item.title" />
          </li>
        </ul>
      </template>
      <template v-else>
        <p class="bulk-count">{{ t('workItem.bulk.selected', { count: rows.length }) }}</p>
        <ul class="bulk-rows">
          <li
            v-for="row in rows"
            :key="row.item.work_item_id"
            class="bulk-preview"
          >
            <span
              ><strong>{{ row.item.reference }}</strong> <span v-work-item-title="row.item.title"
            /></span>
            <span
              v-if="row.outcome !== 'stale' && row.outcome !== 'full'"
              class="bulk-values"
              >{{ changeText(row.item) }}</span
            >
            <span
              v-if="applied || row.outcome !== 'ready'"
              role="status"
              >{{ row.message || t(`workItem.bulk.${row.outcome}`, { limit: MAX_LABELS }) }}</span
            >
            <VButton
              v-if="row.outcome === 'saved'"
              size="compact"
              :disabled="busy"
              @click="restore(row)"
              >{{ restoreLabel }}</VButton
            >
            <VButton
              v-if="
                row.outcome === 'stale' ||
                row.outcome === 'failed' ||
                row.outcome === 'restoreFailed'
              "
              size="compact"
              :disabled="busy"
              @click="refresh(row)"
              >{{ t('workItem.bulk.reread') }}</VButton
            >
            <VButton
              v-if="applied && !busy && row.outcome === 'retry'"
              size="compact"
              @click="run(row)"
              >{{ t('workItem.bulk.retry') }}</VButton
            >
          </li>
        </ul>
      </template>
    </div>
    <template #footer>
      <VButton
        v-if="!choosing && !applied"
        :disabled="busy"
        @click="editSelection"
        >{{ t('workItem.bulk.back') }}</VButton
      >
      <VButton
        v-else
        ref="done"
        :disabled="busy"
        @click="emit('close')"
        >{{ t('drawer.close') }}</VButton
      >
      <VButton
        v-if="choosing"
        variant="primary"
        :disabled="!selected.length"
        @click="choosing = false"
        >{{ t('workItem.bulk.next', { count: selected.length }) }}</VButton
      >
      <VButton
        v-else-if="!rows.length"
        variant="primary"
        :disabled="!value || Boolean(issue) || !selected.length"
        @click="preview"
        >{{ t('workItem.bulk.preview', { count: selected.length }) }}</VButton
      >
      <template v-else-if="!applied">
        <span class="bulk-summary">{{ t(`workItem.bulk.${field}`) }} · {{ fieldValue }}</span>
        <VButton
          variant="primary"
          :disabled="busy || !remaining.length"
          @click="run()"
          >{{ t('workItem.bulk.apply', { count: remaining.length }) }}</VButton
        >
      </template>
      <VButton
        v-else-if="remaining.length && running"
        ref="pause"
        :disabled="pausing"
        @click="pausing = true"
        >{{ t('workItem.bulk.pause') }}</VButton
      >
      <VButton
        v-else-if="remaining.length"
        ref="resume"
        variant="primary"
        :disabled="busy"
        @click="run()"
        >{{ t('workItem.bulk.resume', { count: remaining.length }) }}</VButton
      >
    </template>
  </DialogFrame>
</template>

<style scoped>
.board-actions {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-4);
  justify-content: space-between;
  align-items: center;
}

.board-count {
  margin: 0;
  font: var(--font-detail);
}

.board-summary,
.board-tools {
  display: flex;
  gap: var(--space-2);
  justify-content: space-between;
  align-items: center;
}

/* Keep the board usable when the scope, filter and counts above it also wrap. */
@container workspace (width <= 624px) {
  .board-actions {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--space-1);
  }

  .board-tools {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: var(--space-1);
    align-items: stretch;

    .board-tool {
      --space-compact-button-inset: var(--space-1);
      --size-button-target: var(--size-control-target);

      text-wrap: balance;
      overflow-wrap: anywhere;
      white-space: normal;
    }
  }
}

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

.bulk-summary {
  flex: 1 1 auto;
  overflow-wrap: anywhere;
}

.bulk-check {
  min-block-size: var(--size-control-target);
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

.bulk-values {
  white-space: pre-wrap;
}
</style>
