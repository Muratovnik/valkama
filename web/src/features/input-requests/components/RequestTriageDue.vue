<script setup lang="ts">
/**
 * The reminders in Findings: one per space whose stack of work waiting
 * for a triage review has grown past the owner's thresholds, as the list's read carries them
 * (`triage_due`). Each says the space, how many of the stack's cards no review has marked, and
 * how long the oldest of them has waited, counted here from when it entered, since the read
 * carries no clock of the server.
 *
 * A line is no question: nothing answers it, it counts in no total, and focus never lands on it
 * after an answer. The whole line is the link to that space's board narrowed to the cards it
 * counts (`open`, with the route), whatever scope the section was opened over: the line's own
 * space, by the ref of the source the read found it in. Each line carries its space's
 * key as `data-triage-due` and its words as `data-triage-due-words`, the hooks a check selects
 * them by.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { filterRouteState } from '@/entities/work-item/utils/workFilter.ts'

import type { InputRequestList } from '@/shared/api/inputRequestModel.ts'
import { planningSpaceRoute } from '@/shared/api/planningTarget.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import { takeLinkPress } from '@/shared/lib/linkPress.ts'
import { spanWords, spanWordsOf } from '@/shared/lib/timeSpan.ts'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{ lines: InputRequestList['triage_due'] }>()
const emit = defineEmits<{ open: [route: PlatformRoute] }>()
const { t } = useI18n()
/** The cards a line counts: those of the space's stack no review has marked. */
const AWAITING = filterRouteState({ text: '', triage: true })
const rows = computed(() => {
  // Counted when the read arrives: each read hands a new list, so the age follows the poll.
  const now = Date.now()
  return props.lines.map((line) => ({
    // Two stores may hold a space of one key; the source's ref tells them apart.
    id: JSON.stringify(line.space_ref),
    key: line.space.key,
    text: t(line.count === 1 ? 'requests.hub.triageDueOne' : 'requests.hub.triageDue', {
      count: line.count,
      age: spanWords(Math.max(0, now - Date.parse(line.oldest_at)), spanWordsOf(t)),
    }),
    name: line.space.name,
    route: { ...planningSpaceRoute(line.space_ref), state: { ...AWAITING } },
  }))
})
const links = computed(() =>
  rows.value.map((row) => ({ ...row, href: serializePlatformRoute(row.route) })),
)
function follow(event: MouseEvent, route: PlatformRoute) {
  if (takeLinkPress(event)) emit('open', route)
}
</script>

<template>
  <ul class="request-due">
    <li
      v-for="row in links"
      :key="row.id"
      :data-triage-due="row.key"
    >
      <a
        class="request-due-line row-state boxed"
        :href="row.href"
        @click="follow($event, row.route)"
        @auxclick="follow($event, row.route)"
      >
        <span class="request-due-space">{{ row.name }}</span>
        <span
          class="request-due-words"
          data-triage-due-words
          >{{ row.text }}</span
        >
        <VIcon
          class="request-due-way"
          name="chevron-right"
          :size="16"
        />
      </a>
    </li>
  </ul>
</template>

<style scoped src="@/shared/ui/rowStates.css"></style>

<style scoped>
.request-due {
  display: grid;
  gap: var(--space-1);
  padding: 0;
  margin: 0;
  list-style: none;
}

/* The space's name and how much waits there, the way in at the line's end. */
.request-due-line {
  display: grid;
  grid-template-columns: minmax(8rem, 14rem) minmax(0, 1fr) auto;
  gap: 0 var(--space-3);
  align-items: center;
  min-block-size: var(--size-control-target);
  padding: var(--space-2) var(--space-3);
  text-decoration: none;

  @container workspace (width <= 586px) {
    grid-template-columns: minmax(0, 1fr) auto;
  }
}

.request-due-space {
  color: var(--color-text);
  font: var(--font-name);
  overflow-wrap: anywhere;
}

.request-due-words {
  color: var(--color-text-muted);
  font: var(--font-detail);
  overflow-wrap: anywhere;

  @container workspace (width <= 586px) {
    grid-row: 2;
  }
}

.request-due-way {
  color: var(--color-text-muted);
}
</style>
