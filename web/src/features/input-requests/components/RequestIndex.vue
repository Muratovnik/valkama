<script setup lang="ts">
/**
 * The questions of «Needs my answer» as a list to choose one from: whose task each is, its
 * title, and the first words of what is asked. The one on show is marked as the current one. A
 * row also says that something is written in its question and not sent, and, once the question no
 * longer waits, how it ended.
 *
 * The rows are one Tab stop, the question on show or the first; the arrows, Home and End walk
 * them and choose nothing, since each question chosen is a step of the browser's history.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { requestIdentity } from '@/features/input-requests/utils/requestIdentity.ts'

import { vWorkItemTitle } from '@/entities/work-item/components/workItemTitle.ts'

import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'
import { walkFocus } from '@/shared/lib/moveFocus.ts'
import { NAVIGATION_KEYS } from '@/shared/lib/navigationKeys.ts'
import { plainText } from '@/shared/lib/richText.ts'
import { spaceName, useSpaceNames } from '@/shared/lib/spaceNames.ts'
import { useComposedText } from '@/shared/lib/useComposedText.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'

const props = defineProps<{
  /** The identity of the question on show; empty for none. */
  chosen: string
  /** The identities of the questions that hold something not sent. */
  drafted: ReadonlySet<string>
  entries: readonly InputRequestEntry[]
  label: string
  /** The identities of the questions still waiting. */
  waiting: ReadonlySet<string>
}>()
const emit = defineEmits<{ choose: [entry: InputRequestEntry] }>()
const { t } = useI18n()
const composed = useComposedText()
const spaces = useSpaceNames()
const list = ref<HTMLElement | null>(null)

function placeOf({ request, target }: InputRequestEntry) {
  const name = spaceName(spaces.value, target.space_ref)
  const bare = name === target.space_ref.space_key && request.reference.startsWith(`${name}-`)
  return bare ? request.reference : `${request.reference} · ${name}`
}
function stateOf(entry: InputRequestEntry, key: string) {
  if (props.drafted.has(key)) return t('requests.hub.draft')
  return props.waiting.has(key) ? '' : t(`requests.${entry.request.status}`)
}
const keyed = computed(() => props.entries.map((entry) => ({ entry, key: requestIdentity(entry) })))
const stop = computed(() =>
  keyed.value.some(({ key }) => key === props.chosen) ? props.chosen : keyed.value[0]?.key,
)
const rows = computed(() =>
  keyed.value.map(({ entry, key }) => {
    const selected = key === props.chosen
    const waits = props.waiting.has(key)
    return {
      entry,
      key,
      asked: plainText(composed.prompt(entry.request)),
      place: placeOf(entry),
      state: stateOf(entry, key),
      look: { selected, settled: !waits },
      current: selected ? ('true' as const) : undefined,
      identity: waits ? key : undefined,
      tabindex: key === stop.value ? 0 : -1,
    }
  }),
)
const buttons = () => [...(list.value?.querySelectorAll<HTMLElement>('.request-row') ?? [])]
function walk(event: KeyboardEvent) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  const all = buttons()
  const at = all.indexOf(event.currentTarget as HTMLElement)
  const to = {
    [NAVIGATION_KEYS.first]: 0,
    [NAVIGATION_KEYS.last]: all.length - 1,
    [NAVIGATION_KEYS.next]: Math.min(at + 1, all.length - 1),
    [NAVIGATION_KEYS.previous]: Math.max(at - 1, 0),
  }[event.key]
  if (to === undefined) return
  event.preventDefault()
  walkFocus(all[to])
}
/** The row of a question by its identity, while the list draws one. */
const rowOf = (key: string) => buttons()[rows.value.findIndex((row) => row.key === key)] ?? null
/** The row that Tab stops at. */
const stopRow = () => rowOf(stop.value ?? '')
defineExpose({ rowOf, stopRow })
</script>

<template>
  <ul
    ref="list"
    class="request-index"
    :aria-label="label"
  >
    <li
      v-for="{ asked, current, entry, identity, key, look, place, state, tabindex } in rows"
      :key="key"
    >
      <button
        type="button"
        class="request-row row-state"
        :class="look"
        :aria-current="current"
        :tabindex="tabindex"
        :data-request-waiting="identity"
        @click="emit('choose', entry)"
        @keydown="walk"
      >
        <span class="request-row-line">
          <span
            v-tooltip.clipped="place"
            class="request-row-place one-line"
            >{{ place }}</span
          >
          <span
            v-if="state"
            class="request-row-state"
            >{{ state }}</span
          >
        </span>
        <span
          v-work-item-title="entry.request.title"
          v-tooltip.clipped="entry.request.title"
          class="request-row-title two-lines"
        />
        <span
          v-tooltip.clipped="asked"
          class="request-row-asked one-line"
          >{{ asked }}</span
        >
      </button>
    </li>
  </ul>
</template>

<style scoped src="@/shared/ui/rowStates.css"></style>

<style scoped>
.request-index {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-1);
  padding: 0;
  margin: 0;
  list-style: none;
}

.request-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-half);
  min-width: 0;
  inline-size: 100%;
  padding: var(--space-2) var(--space-3);
  border: 0;
  color: var(--color-text);
  font: var(--font-detail);
  text-align: start;
  cursor: pointer;
}

.request-row-line {
  display: flex;
  gap: var(--space-2);
  justify-content: space-between;
  min-width: 0;
}

.request-row-place,
.request-row-asked {
  color: var(--color-text-muted);
  font: var(--font-note);
}

.request-row-state {
  flex: none;
  font: var(--font-note);
}

.settled .request-row-title {
  color: var(--color-text-muted);
}
</style>
