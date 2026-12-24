<script setup lang="ts">
/**
 * The goals and stages that wait for the person's word to start (`useStartHolds`), the longest
 * wait first. Each row names the card and opens it, says how many open tasks stand under it at any
 * depth and since when it waits, and starts it with one press. One under another that waits too
 * says so: starting it alone lets no work go.
 *
 * «Start all» asks once more in place, with how many start and how many tasks agents may then
 * take. It starts what stood here when it asked and still waits: one held since does not join.
 * Tasks under two that wait are counted once, with the upper one.
 *
 * A row started leaves, and focus goes to the one that takes its place, or, after the last and
 * after all, to the line that says what went. It is the row that takes focus and not its press: a
 * key held down or pressed twice would start the next one too. One somebody else started leaves
 * as well, and the keyboard that stood in it stays at its place. One that did not start stays
 * with its reason.
 *
 * Rows move under a pointer that rests: the one started leaves, and a read takes one away or puts
 * a line over the list. So a press on another row than the pointer last moved over, or at the
 * point of the press before (`strayPress`), starts nothing.
 *
 * A row carries `data-start-hold` with its reference, its facts `data-start-facts`, what it waits
 * under `data-start-over` and why it did not start `data-row-why`: the hooks a check selects by.
 */
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useEventListener } from '@vueuse/core'

import type { Inbox } from '@/features/input-requests/composables/useInbox.ts'
import type { StartRow } from '@/features/input-requests/composables/useStartHolds.ts'

import { vWorkItemTitle } from '@/entities/work-item/components/workItemTitle.ts'
import { writeFailure } from '@/entities/work-item/utils/writeFailure.ts'

import { planningTargetRoute } from '@/shared/api/planningTarget.ts'
import type { PlanningTarget } from '@/shared/api/planningTarget.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'
import { failureSentence } from '@/shared/lib/failureWords.ts'
import { focusOnNothing, grantFocus } from '@/shared/lib/focusRight.ts'
import { takeLinkPress } from '@/shared/lib/linkPress.ts'
import { moveFocus } from '@/shared/lib/moveFocus.ts'
import { useDayWords } from '@/shared/lib/usePutOffDay.ts'
import ConfirmStrip from '@/shared/ui/ConfirmStrip.vue'
import { stopStrayPresses, strayThisPress } from '@/shared/ui/strayPress.ts'
import VButton from '@/shared/ui/VButton.vue'

const props = defineProps<{ starts: Inbox['starts'] }>()
const emit = defineEmits<{ select: [target: PlanningTarget] }>()
const { t } = useI18n()
const day = useDayWords()
/** Holds a day's number to its month at the end of a phone's line. */
const NBSP = '\u{A0}'
const root = ref<HTMLElement | null>(null)
const resultLine = ref<HTMLElement | null>(null)
const rowOf = (node: EventTarget | null) =>
  node instanceof Element ? node.closest<HTMLElement>('[data-start-hold]') : null
/** The row the pointer last moved over, by its card: what a press that follows is aimed at. */
let aimed: string | undefined
useEventListener(
  document,
  'pointermove',
  (event) => {
    aimed = rowOf(event.target)?.dataset.startHold
  },
  { capture: true, passive: true },
)
// A finger comes down with no move before it, on what it sees.
useEventListener(root, 'pointerdown', (event) => {
  if (event.pointerType === 'mouse' && rowOf(event.target)?.dataset.startHold !== aimed)
    strayThisPress()
})
onMounted(() => stopStrayPresses(root.value))

const lines = computed(() =>
  props.starts.rows.map((row) => {
    const { hold } = row
    const { reference } = hold.target
    return {
      row,
      reference,
      href: serializePlatformRoute(planningTargetRoute(hold.target)),
      facts: t(`requests.hub.start.${hold.kind}`, {
        n: hold.open_tasks,
        since: day(new Date(hold.since)).replaceAll(' ', NBSP),
      }),
      over: hold.waits_on ? t('requests.hub.start.over', { reference: hold.waits_on }) : '',
      why: row.error === undefined ? '' : failureSentence(writeFailure(row.error, t)),
      name: t('requests.hub.start.startOf', { reference }),
      busy: row.busy || undefined,
    }
  }),
)

const resultText = computed(() => {
  // Many writes take seconds; one is over before its words could be read.
  const out = props.starts.rows.filter(({ busy }) => busy).length
  if (out > 1) return t('requests.hub.start.sending', { n: out })
  const end = props.starts.result
  if (!end) return ''
  const sent = end.went.length
  const failed = end.stayed.filter(({ key }) => props.starts.rows.some((row) => row.key === key))
  const total = sent + end.stayed.length
  if (failed.length) return t('requests.hub.start.sentPart', { sent, total, failed: failed.length })
  // Read again since, what did not go waits no more: somebody else started or closed it.
  if (end.stayed.length) return t('requests.hub.start.sentRest', { sent, total })
  return total === 1
    ? t('requests.hub.start.sentOne', { reference: end.went[0].hold.target.reference })
    : t('requests.hub.start.sent', { sent, total })
})

/** The rows «Start all» asked about, while it asks. */
const asked = ref<readonly string[] | null>(null)
const askedRows = computed(() =>
  props.starts.startable.filter(({ key }) => asked.value?.includes(key)),
)
const question = computed(() => {
  const n = askedRows.value.length
  // What stands under another that waits is in that one's number already.
  const free = askedRows.value.filter(({ hold }) => hold.waits_on === null)
  const tasks = free.reduce((sum, { hold }) => sum + hold.open_tasks, 0)
  return t(tasks ? 'requests.hub.start.ask' : 'requests.hub.start.askNone', { n, tasks })
})
watch(askedRows, (rows) => {
  if (!rows.length) asked.value = null
})

function ask() {
  asked.value = props.starts.startable.map(({ key }) => key)
}
function open(event: MouseEvent, target: PlanningTarget) {
  if (takeLinkPress(event)) emit('select', target)
}
const drawn = () => [...(root.value?.querySelectorAll<HTMLElement>('[data-start-hold]') ?? [])]
/** Takes focus to the row now at this place, or to the last, or with none left to the line. */
function landAt(at: number) {
  const left = drawn()
  moveFocus(left[Math.min(at, left.length - 1)] ?? resultLine.value ?? root.value)
}
async function startOne(row: StartRow, event: MouseEvent) {
  const pressed = rowOf(event.currentTarget)
  const at = pressed ? drawn().indexOf(pressed) : 0
  const focus = grantFocus()
  if (!(await props.starts.start([row.key]))) return
  await nextTick()
  if (props.starts.rows.some(({ key }) => key === row.key)) return
  focus.take(() => landAt(at))
}
watch(
  () => props.starts.rows,
  async () => {
    const at = drawn().findIndex((one) => one.contains(document.activeElement))
    if (at < 0) return
    await nextTick()
    if (focusOnNothing()) landAt(at)
  },
)
async function startAll() {
  const keys = askedRows.value.map(({ key }) => key)
  const focus = grantFocus()
  asked.value = null
  if (!(await props.starts.start(keys))) return
  await nextTick()
  focus.take(() => moveFocus(resultLine.value))
}
</script>

<template>
  <div
    ref="root"
    class="start-holds"
    tabindex="-1"
  >
    <div
      v-if="resultText || starts.startable.length > 1"
      class="start-head"
    >
      <p
        v-if="resultText"
        ref="resultLine"
        class="start-result focus-landing"
        role="status"
        tabindex="-1"
      >
        {{ resultText }}
      </p>
      <VButton
        v-if="starts.startable.length > 1"
        v-show="!asked"
        class="start-all"
        @click="ask"
        >{{ t('requests.hub.start.all', { n: starts.startable.length }) }}</VButton
      >
    </div>
    <ConfirmStrip
      v-if="asked"
      :message="question"
      :confirm-label="t('requests.hub.start.confirm', { n: askedRows.length })"
      :cancel-label="t('workItem.cancel')"
      @cancel="asked = null"
      @confirm="startAll"
    />
    <ul
      v-if="lines.length"
      class="start-list"
      :aria-label="t('requests.hub.start.list')"
    >
      <li
        v-for="{ row, reference, href, facts, over, why, name, busy } in lines"
        :key="row.key"
        class="start-row"
        tabindex="-1"
        :data-start-hold="reference"
      >
        <div class="start-words">
          <a
            class="start-card"
            :href="href"
            @click="open($event, row.hold.target)"
            @auxclick="open($event, row.hold.target)"
            >{{ reference }} · <span v-work-item-title="row.hold.title"
          /></a>
          <span
            class="start-facts"
            data-start-facts
            >{{ facts }}</span
          >
          <span
            v-if="over"
            class="start-facts"
            data-start-over
            >{{ over }}</span
          >
          <span
            v-if="why"
            class="start-why"
            role="status"
            data-row-why
            >{{ why }}</span
          >
        </div>
        <VButton
          v-if="row.hold.target.writable"
          size="compact"
          :aria-label="name"
          :aria-disabled="busy"
          @click="startOne(row, $event)"
          >{{ t('workItem.closeActions.onWord.start') }}</VButton
        >
      </li>
    </ul>
  </div>
</template>

<style scoped>
.start-holds,
.start-list {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-2);
  min-width: 0;
}

.start-list {
  gap: var(--space-1);
  padding: 0;
  margin: 0;
  list-style: none;
}

/* The line of what went and the press for all, which keeps the end where the line leaves it. */
.start-head {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-3);
  align-items: center;
  min-width: 0;
}

.start-result {
  min-width: 0;
  margin: 0;
  font: var(--font-label);
  overflow-wrap: anywhere;
}

.start-all {
  margin-inline-start: auto;
}

/* The press stands at the row's end on its first lines, at a phone's width too: under the words
   it would make each of many rows a line taller. */
.start-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: var(--space-3);
  align-items: center;
  min-width: 0;
  padding: var(--space-2) var(--space-3);
  background: var(--color-surface-muted);
  border-radius: var(--radius-control);
}

.start-words {
  display: grid;
  justify-items: start;
  min-width: 0;
  font: var(--font-label);
  overflow-wrap: anywhere;
}

.start-facts {
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.start-why {
  color: var(--color-danger);
  font: var(--font-detail);
}
</style>
