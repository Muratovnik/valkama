<script setup lang="ts">
/**
 * The way back from the last bulk pass over this space. A strip under the view says how many
 * tasks the pass changed and until when it can be returned, and stays after the pass's window
 * has closed and after a reload (`useBulkPass`). One press returns every task, in a window that
 * counts them and names each one left in part or whole, with why.
 *
 * What came back leaves the pass at once, so a return that stopped half way goes on with the
 * rest. A task whose answer never came stays in it and is asked again.
 */
import { computed, onBeforeUnmount, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { returnTask, useBulkPass } from '@/pages/planning/composables/useBulkPass.ts'
import type { PassEntry } from '@/pages/planning/composables/useBulkPass.ts'

import { vWorkItemTitle } from '@/entities/work-item/components/workItemTitle.ts'
import { writeFailure } from '@/entities/work-item/utils/writeFailure.ts'

import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import DialogFrame from '@/shared/ui/DialogFrame.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  space: PlanningSpaceRef
  /** The next pass is being put together, and the strip leaves it the room. */
  quiet?: boolean
}>()
const emit = defineEmits<{ changed: []; close: [] }>()
const { d, t } = useI18n()
const { drop, forget, pass, until } = useBulkPass(() => props.space)

interface Row {
  entry: PassEntry
  failed: boolean
  reason: string
  title: string
}

const count = computed(() => pass.value?.entries.length ?? 0)
const open = ref(false)
const running = ref(false)
const total = ref(0)
const returned = ref(0)
/** The tasks that did not come back as they were, in the order they were met. */
const rows = ref<Row[]>([])
const failed = computed(() => rows.value.filter((row) => row.failed).length)
const kept = computed(() => rows.value.length - failed.value)
const progress = computed(() =>
  running.value
    ? t('workItem.bulk.undoing', { done: returned.value + rows.value.length, total: total.value })
    : t('workItem.bulk.undone', { done: returned.value, total: total.value }),
)
/** Within a day of now, so the year would say nothing. */
const untilWords = computed(() =>
  d(until.value, { day: 'numeric', month: 'short', hour: 'numeric', minute: 'numeric' }),
)
let present = true
onBeforeUnmount(() => {
  present = false
})

async function giveBack(entry: PassEntry) {
  try {
    const { item, kept: why } = await returnTask(entry, props.space)
    forget(entry.id)
    if (!why) {
      returned.value += 1
      return
    }
    const priority = item ? t(`priority.${item.priority}`) : ''
    const reason = t(`workItem.bulk.kept.${why}`, { priority })
    rows.value.push({ entry, failed: false, reason, title: item?.title ?? '' })
  } catch (error) {
    const reason = t('workItem.bulk.returnFailed', { reason: writeFailure(error, t) })
    rows.value.push({ entry, failed: true, reason, title: '' })
  }
}

async function run(entries: readonly PassEntry[]) {
  running.value = true
  for (const entry of entries) {
    if (!present) return
    await giveBack(entry)
  }
  running.value = false
  if (present) emit('changed')
}

function start() {
  const entries = pass.value?.entries
  if (!entries || running.value) return
  open.value = true
  total.value = entries.length
  returned.value = 0
  rows.value = []
  void run(entries)
}
function again() {
  const entries = rows.value.filter((row) => row.failed).map((row) => row.entry)
  rows.value = rows.value.filter((row) => !row.failed)
  void run(entries)
}
function close() {
  if (running.value) return
  open.value = false
  emit('close')
}
function dismiss() {
  drop()
  emit('close')
}
defineExpose({ start })
</script>

<template>
  <section
    v-if="count && !open && !quiet"
    class="bulk-undo"
    :aria-label="t('workItem.bulk.undoTitle')"
  >
    <p class="bulk-undo-words">
      {{ t('workItem.bulk.passed', count) }}
      <span class="bulk-undo-until">{{
        t('workItem.bulk.passedUntil', { until: untilWords })
      }}</span>
    </p>
    <VButton
      size="compact"
      @click="start"
      >{{ t('workItem.bulk.undoAll', { count }) }}</VButton
    >
    <VButton
      v-tooltip.name="t('workItem.bulk.undoDismiss')"
      size="compact"
      variant="ghost"
      :aria-label="t('workItem.bulk.undoDismiss')"
      icon
      @click="dismiss"
      ><VIcon name="close"
    /></VButton>
  </section>
  <DialogFrame
    v-if="open"
    :open="true"
    :busy="running"
    :title="t('workItem.bulk.undoTitle')"
    :close-label="t('drawer.close')"
    @close="close"
  >
    <div class="bulk-undo-result">
      <p
        class="bulk-undo-count"
        role="status"
      >
        <strong>{{ progress }}</strong>
        <template v-if="kept"> · {{ t('workItem.bulk.undoKept', { count: kept }) }}</template>
        <template v-if="failed">
          · {{ t('workItem.bulk.undoFailedCount', { count: failed }) }}</template
        >
      </p>
      <ul
        v-if="rows.length"
        class="bulk-undo-rows"
      >
        <li
          v-for="row in rows"
          :key="row.entry.id"
        >
          <strong>{{ row.entry.reference }}</strong> <span v-work-item-title="row.title" />
          <p class="bulk-undo-reason">{{ row.reason }}</p>
        </li>
      </ul>
    </div>
    <template #footer>
      <VButton
        v-if="failed && !running"
        @click="again"
        >{{ t('workItem.bulk.undoAgain', { count: failed }) }}</VButton
      >
      <VButton
        variant="primary"
        :disabled="running"
        @click="close"
        >{{ t('drawer.close') }}</VButton
      >
    </template>
  </DialogFrame>
</template>

<style scoped>
.bulk-undo {
  display: flex;
  flex: none;
  gap: var(--space-2);
  align-items: center;
}

.bulk-undo-words {
  flex: 1 1 auto;
  min-width: 0;
  margin: 0;
  font: var(--font-detail);
}

.bulk-undo-until,
.bulk-undo-reason {
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.bulk-undo-result,
.bulk-undo-rows {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
  overflow-wrap: anywhere;
}

.bulk-undo-count,
.bulk-undo-reason,
.bulk-undo-rows {
  padding: 0;
  margin: 0;
  list-style: none;
}
</style>
