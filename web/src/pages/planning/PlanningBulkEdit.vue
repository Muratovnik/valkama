<script setup lang="ts">
/**
 * Changing the labels and the priority of many tasks at once: the tasks are chosen, on the
 * board or in the window's own list, then what to change, all of it in one step, then one
 * preview says how many tasks each part touches and what each task becomes. A task is written
 * in one write, and the pass is remembered (`useBulkPass`), so it can be returned whole here
 * or after the window has closed (`PlanningBulkUndo`).
 */
import { computed, nextTick, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { returnTask, useBulkPass } from '@/pages/planning/composables/useBulkPass.ts'
import type { PassEntry } from '@/pages/planning/composables/useBulkPass.ts'
import {
  changesNothing,
  editFor,
  holdsEdit,
  labelsAfter,
  requestOf,
} from '@/pages/planning/utils/bulkChange.ts'
import type { BulkItem, FieldEdit } from '@/pages/planning/utils/bulkChange.ts'

import { useVisibleCheckboxes } from '@/widgets/work-item-views/composables/useTileSelection.ts'

import LabelPicker from '@/features/work-item-labels/LabelPicker.vue'

import { vWorkItemTitle } from '@/entities/work-item/components/workItemTitle.ts'
import type { WorkFilter } from '@/entities/work-item/utils/workFilter.ts'

import { fetchWorkItem, planningRefusal, updateReviewedFields } from '@/shared/api/planningApi.ts'
import { MAX_LABELS, PRIORITIES } from '@/shared/api/planningModel.ts'
import { sameSpace } from '@/shared/api/platformPlanningRefs.ts'
import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import { focusOnNothing } from '@/shared/lib/focusRight.ts'
import { moveFocus } from '@/shared/lib/moveFocus.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import { holdsTerm, termOf } from '@/shared/lib/textFold.ts'
import { explicitlyRefused } from '@/shared/lib/useDialogWrite.ts'
import { useMoreRows } from '@/shared/lib/useMoreRows.ts'
import ChoiceSelect from '@/shared/ui/ChoiceSelect.vue'
import DialogFrame from '@/shared/ui/DialogFrame.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VField from '@/shared/ui/VField.vue'
import VIcon from '@/shared/ui/VIcon.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'

const props = defineProps<{
  items: readonly SelectableItem[]
  space: PlanningSpaceRef
  boardFilter?: WorkFilter
  matches?: number
  panelOpen?: boolean
}>()
const emit = defineEmits<{ changed: []; close: []; undo: [] }>()
const { t } = useI18n()
type Outcome =
  | 'stale'
  | 'full'
  | 'ready'
  | 'retry'
  | 'saving'
  | 'saved'
  | 'unchanged'
  | 'failed'
  | 'returned'
  | 'returnFailed'
  | 'kept'
type SelectableItem = BulkItem & { open: boolean } & { other_space?: { key: string } | null }
type Entry = {
  edit: FieldEdit
  item: BulkItem
  message: string
  outcome: Outcome
  passed?: PassEntry
}
const choosing = ref(true)
const stepHeading = ref<HTMLElement>()
const adding = ref<string[]>([])
const removing = ref<string[]>([])
/** Labels typed and not chosen yet, which leaving their field chooses (`LabelPicker`). */
const typed = ref({ add: '', remove: '' })
const priority = ref('')
const fieldsBox = useTemplateRef<HTMLElement>('fieldsBox')
const filter = ref('')
const PAGE_SIZE = 50
const picked = ref(new Map<string, BulkItem>())
const resetByFilter = ref(false)
const rows = ref<Entry[]>([])
/** The step that asks for the change starts in its first field: what is typed there is a label. */
watch(
  [choosing, () => rows.value.length > 0],
  () => placeFocus(fieldsBox.value?.querySelector('input') ?? stepHeading.value),
  { flush: 'post' },
)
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

const priorities = computed(() => [
  { value: '', label: t('workItem.bulk.priorityKept') },
  ...PRIORITIES.map((value) => ({ value, label: t(`priority.${value}`) })),
])
const change = computed(() => ({
  add: adding.value,
  remove: removing.value,
  priority: priority.value,
}))
const chosenAny = computed(() =>
  Boolean(
    adding.value.length ||
    removing.value.length ||
    priority.value ||
    typed.value.add ||
    typed.value.remove,
  ),
)
/** A label is added or taken off, never both: the choice made last stands. */
function setAdding(labels: string[]) {
  adding.value = labels
  removing.value = removing.value.filter((label) => !labels.includes(label))
}
function setRemoving(labels: string[]) {
  removing.value = labels
  adding.value = adding.value.filter((label) => !labels.includes(label))
}
const pass = useBulkPass(() => props.space)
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
/** The labels the selected tasks carry, the only ones that can come off them. */
const carried = computed(() => [
  ...new Set([...removing.value, ...selected.value.flatMap((item) => item.labels)]),
])

watch(
  () => JSON.stringify(props.boardFilter),
  () => {
    if (!props.boardFilter || applied.value || !picked.value.size) return
    clearPicked()
    resetByFilter.value = true
    editSelection()
  },
)
function chooseChange() {
  if (selected.value.length) choosing.value = false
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
  const edit = editFor(item, change.value)
  if (changesNothing(edit)) return 'unchanged'
  if (labelsAfter(item, edit).length > MAX_LABELS) return 'full'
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
/** A press on the button takes focus out of a label's field first, which chooses what is typed. */
async function preview() {
  await nextTick()
  if (!chosenAny.value || !selected.value.length) return
  rows.value = selected.value.map((item) => ({
    item,
    edit: editFor(item, change.value),
    outcome: review(item),
    message: '',
  }))
}
const listed = (labels: readonly string[]) =>
  labels.map((label) => JSON.stringify(label)).join(', ') || t('workItem.bulk.noLabels')
/** What the row's task becomes, a line for each field that changes. */
function changeLines({ item, edit }: Entry) {
  const lines = []
  if (edit.added.length || edit.removed.length)
    lines.push({
      name: t('workItem.bulk.labels'),
      text: `${listed(item.labels)} → ${listed(labelsAfter(item, edit))}`,
    })
  if (edit.priority)
    lines.push({
      name: t('workItem.bulk.priority'),
      text: [edit.priority.from, edit.priority.to]
        .map((value) => t(`priority.${value}`))
        .join(' → '),
    })
  return lines
}
const drawsChange = (row: Entry) => row.outcome !== 'stale' && row.outcome !== 'full'
/** What the pass is about to do, each part with the number of tasks it touches. */
const plan = computed(() => {
  const ready = rows.value.filter((row) => row.outcome === 'ready')
  const count = (touches: (edit: FieldEdit) => boolean) =>
    ready.filter((row) => touches(row.edit)).length
  const barred = rows.value.filter((row) => !drawsChange(row)).length
  const same = rows.value.filter((row) => row.outcome === 'unchanged').length
  const lines = [
    ...change.value.add.map((label) => {
      const n = count((edit) => edit.added.includes(label))
      return t('workItem.bulk.planAdd', { label, n }, n)
    }),
    ...change.value.remove.map((label) => {
      const n = count((edit) => edit.removed.includes(label))
      return t('workItem.bulk.planRemove', { label, n }, n)
    }),
  ]
  if (change.value.priority) {
    const n = count((edit) => edit.priority !== null)
    lines.push(
      t('workItem.bulk.planPriority', { priority: t(`priority.${change.value.priority}`), n }, n),
    )
  }
  if (same) lines.push(t('workItem.bulk.planSame', same))
  if (barred) lines.push(t('workItem.bulk.planBarred', barred))
  return lines
})
function explain(error: unknown) {
  const refusal = planningRefusal(error)
  if (refusal?.code === 'revision_conflict') return t('workItem.bulk.conflict')
  if (refusal?.code === 'field_changes_state') return t('workItem.bulk.rule')
  return refusal?.message || t('workItem.bulk.failed')
}
/** Write one task, noted in the pass before the write goes out; true where it changed. */
async function write(row: Entry) {
  const { work_item_id: id, reference, revision } = row.item
  row.message = ''
  row.outcome = 'saving'
  row.passed = { id, reference, revision, ...row.edit }
  pass.note(row.passed)
  try {
    const answer = await updateReviewedFields(id, revision, requestOf(row.edit))
    if (answer.revision === revision) {
      pass.forget(id)
      row.outcome = 'unchanged'
      return false
    }
    const landed = answer.revision === revision + 1 && holdsEdit(answer, row.edit)
    row.outcome = landed ? 'saved' : 'failed'
    if (!landed) row.message = t('workItem.bulk.failed')
    return true
  } catch (error) {
    if (explicitlyRefused(error)) pass.forget(id)
    row.outcome = 'failed'
    row.message = explain(error)
    return false
  }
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
      if (row.outcome !== 'stale') changed = (await write(row)) || changed
    }
  } finally {
    busy.value = false
    running.value = false
    if (changed && present) emit('changed')
  }
}

/** One task of the pass taken back alone, as the whole pass is (`PlanningBulkUndo`). */
async function restore(row: Entry) {
  if (!present || busy.value || !row.passed) return
  busy.value = true
  try {
    const { item, kept } = await returnTask(row.passed, props.space)
    pass.forget(row.passed.id)
    row.outcome = kept ? 'kept' : 'returned'
    row.message = kept
      ? t(`workItem.bulk.kept.${kept}`, { priority: item ? t(`priority.${item.priority}`) : '' })
      : ''
    if (present) emit('changed')
  } catch (error) {
    row.outcome = 'returnFailed'
    row.message = t('workItem.bulk.returnFailed', { reason: explain(error) })
  } finally {
    busy.value = false
  }
}
const returnable = (row: Entry) => row.outcome === 'saved' || row.outcome === 'returnFailed'
/** How many tasks the whole pass would return, the ones without an answer among them. */
const rowsHeading = computed(() =>
  t(applied.value ? 'workItem.bulk.results' : 'workItem.bulk.plan'),
)
const passed = computed(() =>
  rows.value.some((row) => returnable(row)) ? (pass.pass.value?.entries.length ?? 0) : 0,
)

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
    row.item = current
    row.edit = editFor(current, change.value)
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
    <VButton
      size="compact"
      variant="primary"
      :disabled="!selected.length"
      @click="chooseChange"
      >{{ t('workItem.bulk.next', { count: selected.length }) }}</VButton
    >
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
        <template v-else-if="!rows.length">{{ t('workItem.bulk.field') }}</template>
        <template v-else>{{ rowsHeading }}</template>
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
        <div
          ref="fieldsBox"
          class="bulk-change"
        >
          <LabelPicker
            :label="t('workItem.bulk.addLabels')"
            :labels="adding"
            keep-typed
            @labels="setAdding"
            @typed="(label) => (typed.add = label)"
          />
          <LabelPicker
            :label="t('workItem.bulk.removeLabels')"
            :labels="removing"
            :choices="carried"
            :empty-label="t('workItem.bulk.removeEmpty')"
            keep-typed
            @labels="setRemoving"
            @typed="(label) => (typed.remove = label)"
          />
          <VField
            as="div"
            :label="t('workItem.bulk.priority')"
          >
            <ChoiceSelect
              v-model="priority"
              :label="t('workItem.bulk.priority')"
              :options="priorities"
            />
          </VField>
        </div>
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
        <div
          v-if="!applied"
          class="bulk-plan"
          data-bulk-plan
        >
          <p
            v-for="line in plan"
            :key="line"
            class="bulk-plan-line"
          >
            {{ line }}
          </p>
        </div>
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
            <template v-if="drawsChange(row)">
              <span
                v-for="line in changeLines(row)"
                :key="line.name"
                class="bulk-values"
                >{{ line.name }}: {{ line.text }}</span
              >
            </template>
            <span
              v-if="applied || row.outcome !== 'ready'"
              role="status"
              >{{ row.message || t(`workItem.bulk.${row.outcome}`, { limit: MAX_LABELS }) }}</span
            >
            <VButton
              v-if="returnable(row)"
              size="compact"
              :disabled="busy"
              @click="restore(row)"
              >{{ t('workItem.bulk.undoOne') }}</VButton
            >
            <VButton
              v-if="row.outcome === 'stale' || row.outcome === 'failed'"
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
        v-if="applied && passed && !running"
        :disabled="busy"
        @click="emit('undo')"
        >{{ t('workItem.bulk.undoAll', { count: passed }) }}</VButton
      >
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
        @click="chooseChange"
        >{{ t('workItem.bulk.next', { count: selected.length }) }}</VButton
      >
      <VButton
        v-else-if="!rows.length"
        variant="primary"
        :disabled="!chosenAny || !selected.length"
        @click="preview"
        >{{ t('workItem.bulk.preview', { count: selected.length }) }}</VButton
      >
      <template v-else-if="!applied">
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

.bulk-change {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
}

.bulk-plan {
  display: grid;
  gap: var(--space-1);
}

.bulk-plan-line {
  margin: 0;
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
