<script setup lang="ts">
/**
 * Under which organization an item's work ran: a strip of its stretches in the order the work was
 * done, each as long as its time, with a numbered mark where work under one known organization is
 * followed by work under another (`accountStrip` holds that rule); under it each organization with
 * its share of the time and what it spent, and the changes in words.
 *
 * The strip is drawn for the eye. The list names every organization it shows and the changes say
 * where it changed, the organization it starts under included, so no part of it is told by its
 * hue alone. An organization the record does not hold is drawn in the plain neutral and named as
 * unknown in the list, never hatched, since a hatch says a figure not final yet; it is never a
 * change. An organization's id is printed by its start, as an
 * agent's is, and whole in its hint.
 *
 * It stands on the summary's grid (`AgentsUsageSummary`), as the lists beside it do: where the
 * drawer has room, an organization's figures stand in the columns of a role's, and otherwise on
 * the edge a role's start at.
 */
import { computed, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { useElementSize } from '@vueuse/core'

import UsageFacts from '@/widgets/work-item-inspector/components/UsageFacts.vue'
import { accountStrip } from '@/widgets/work-item-inspector/utils/accountStrip.ts'
import { agentIdStart } from '@/widgets/work-item-inspector/utils/agentFacts.ts'
import { useUsageWords } from '@/widgets/work-item-inspector/utils/useUsageWords.ts'

import type { ItemUsage } from '@/shared/api/planningUsageApi.ts'
import { tabularWidth } from '@/shared/lib/textWidth.ts'
import { useFontRevision } from '@/shared/lib/useFontRevision.ts'
import type { PlacedTick } from '@/shared/ui/chartGeometry.ts'
import ChartTicks from '@/shared/ui/ChartTicks.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VDisclosure from '@/shared/ui/VDisclosure.vue'

type Account = ItemUsage['accounts'][number]['account']

const props = defineProps<{ estimated: boolean; usage: ItemUsage }>()

const { t, d } = useI18n()
const { figures, usagePercent } = useUsageWords()

const strip = computed(() =>
  accountStrip(
    props.usage.account_stretches,
    props.usage.accounts.map((line) => line.account),
  ),
)

/** What the card calls an organization: the start of its id, or that it is unknown. */
const nameOf = (account: Account) =>
  account.unknown || account.id === null
    ? t('workItem.usage.accountUnknown')
    : agentIdStart(account.id)
/** The whole id, where the name is only its start. */
const fullOf = (account: Account) =>
  account.id === null || agentIdStart(account.id) === account.id ? undefined : account.id

// The API rounds shares to four decimal places. Seconds still distinguish
// a brief switch in a long session from no participation at all.
function timeShare(line: ItemUsage['accounts'][number]) {
  const total = props.usage.agent_seconds
  const ratio = total > 0 ? line.seconds / total : line.share
  return usagePercent(ratio * 100, 'time')
}

const rows = computed(() =>
  props.usage.accounts.map((line, index) => ({
    key: `${index}:${line.account.id ?? ''}`,
    name: nameOf(line.account),
    full: fullOf(line.account),
    unknown: line.account.unknown,
    slot: strip.value.slotOf(line.account),
    share: t('workItem.usage.accountShare', { share: timeShare(line) }),
    facts: figures(line, props.estimated),
  })),
)

/**
 * The changes in words: the known organization the work starts under, then each change, numbered
 * as over the strip, with when it happened. Nothing to say where it never changed.
 */
const notes = computed(() => {
  const { first, changes } = strip.value
  if (!first || !changes.length) return []
  return [
    {
      key: 'start',
      number: '',
      at: '',
      when: t('workItem.usage.accountStart'),
      name: nameOf(first),
      id: true,
    },
    ...changes.map((change) => ({
      key: String(change.number),
      number: String(change.number),
      at: change.at,
      when: d(new Date(change.at), 'day'),
      name: nameOf(change.account),
      id: !change.account.unknown,
    })),
  ]
})

function edgeOf(offset: number): PlacedTick['edge'] {
  if (offset < 0.05) return 'start'
  return offset > 0.95 ? 'end' : 'middle'
}

/** The changes' numbers over the strip; the first and the last keep inside its edges. */
const { width } = useElementSize(useTemplateRef('plot'))
const fonts = useFontRevision()
const marks = computed<PlacedTick[]>(() => {
  void fonts.value
  // A brief switch can put successive ticks at the same pixel. Only skip the
  // overlapping number. The timeline keeps the boundary and the list keeps every event.
  const visible: PlacedTick[] = []
  let right = -1
  for (const change of strip.value.changes) {
    const text = String(change.number)
    const edge = edgeOf(change.start)
    const size = tabularWidth(text, '--font-line', text.length * 10)
    const shift = { start: 0, middle: size / 2, end: size }
    const left = Math.max(0, Math.min(width.value - size, width.value * change.start - shift[edge]))
    if (width.value && left < right) continue
    visible.push({ key: change.number, text, offset: change.start, edge })
    right = left + size + 6
  }
  return visible
})

const percent = (part: number) => `${part * 100}%`
</script>

<template>
  <div
    class="usage-accounts"
    data-hint-walk
  >
    <div
      ref="plot"
      class="account-plot"
      aria-hidden="true"
    >
      <ChartTicks
        v-if="marks.length"
        class="account-marks"
        along="inline"
        :ticks="marks"
      />
      <div class="account-strip">
        <span
          v-for="part in strip.parts"
          :key="part.key"
          class="account-part series-fill"
          :data-slot="part.slot"
          :style="{ insetInlineStart: percent(part.start), inlineSize: percent(part.size) }"
        />
        <span
          v-for="change in strip.changes"
          :key="change.number"
          class="account-mark"
          :style="{ insetInlineStart: percent(change.start) }"
        />
      </div>
    </div>
    <ul
      class="account-list usage-rows"
      :aria-label="t('workItem.usage.accounts')"
    >
      <li
        v-for="row in rows"
        :key="row.key"
        class="account-row usage-row"
      >
        <span class="account-who">
          <span
            aria-hidden="true"
            class="account-swatch series-fill"
            :data-slot="row.slot"
          />
          <span
            v-tooltip.detail="row.full"
            class="account-name"
            :class="{ 'account-id': !row.unknown }"
            >{{ row.name }}</span
          >
          <span class="account-share">{{ row.share }}</span>
        </span>
        <UsageFacts
          class="account-facts"
          :facts="row.facts"
          columns
        />
      </li>
    </ul>
    <VDisclosure v-if="notes.length">
      <template #summary
        >{{ t('workItem.usage.accountChanges') }} · {{ strip.changes.length }}</template
      >
      <ol
        class="account-changes"
        :aria-label="t('workItem.usage.accountChanges')"
      >
        <li
          v-for="note in notes"
          :key="note.key"
          class="account-change"
        >
          <span
            v-if="note.number"
            class="account-change-number"
            >{{ note.number }}</span
          >
          <time
            v-if="note.at"
            class="account-change-at"
            :datetime="note.at"
            >{{ note.when }}</time><span
            v-else
            class="account-change-at"
            >{{ note.when }}</span
          >
          <span :class="{ 'account-id': note.id }">{{ note.name }}</span>
        </li>
      </ol>
    </VDisclosure>
  </div>
</template>

<style scoped src="@/shared/ui/seriesFill.css"></style>

<style scoped src="@/widgets/work-item-inspector/components/usageRows.css"></style>

<style scoped>
.usage-accounts {
  display: grid;
  grid-template-columns: subgrid;
  row-gap: var(--space-3);
  min-width: 0;

  > * {
    grid-column: 1 / -1;
  }
}

/* The changes' numbers over the strip, at the share of its length where each happened. */
.account-plot {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
}

.account-strip {
  position: relative;
  block-size: var(--space-3);
  overflow: clip;
  border-radius: calc(var(--radius-status) / 2);
}

/* A stretch that took no time still shows as a hair, so its change is not lost. */
.account-part {
  position: absolute;
  inset-block: 0;
  min-inline-size: var(--space-hair);
}

/* A change: a line across the strip in the ink of the text, which no hue next to it hides. */
.account-mark {
  position: absolute;
  inset-block: 0;
  inline-size: var(--space-half);
  background: var(--color-text);
  transform: translateX(-50%);

  @media (forced-colors: active) {
    background: CanvasText;
    forced-color-adjust: none;
  }
}

.account-list {
  grid-template-columns: subgrid;
  padding: 0;
  margin: 0;
  color: var(--color-text);
  font: var(--font-detail);
  font-variant-numeric: tabular-nums;
  list-style: none;
}

.account-who {
  display: flex;
  grid-column: 1 / -1;
  gap: var(--space-2);
  align-items: baseline;
  min-width: 0;
}

.account-swatch {
  flex: none;
  align-self: center;
  inline-size: var(--space-3);
  block-size: var(--space-3);
  border-radius: calc(var(--radius-status) / 2);
}

.account-name {
  min-width: 0;
  overflow-wrap: anywhere;
}

.account-share {
  margin-inline-start: auto;
  color: var(--color-text-muted);
  white-space: nowrap;
}

.account-facts {
  grid-column: 1 / -1;
}

@container drawer (width >= 560px) {
  .account-who {
    grid-column: 1;
  }
}

.account-changes {
  display: grid;
  gap: var(--space-1);
  padding: 0;
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
  list-style: none;
}

.account-change {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-2);
  min-width: 0;
  overflow-wrap: anywhere;
}

.account-change-number {
  color: var(--color-text);
  font-variant-numeric: tabular-nums;
}

.account-change-at {
  color: var(--color-text-tertiary);
}

.account-id {
  font-family: var(--font-family-mono);
}
</style>
