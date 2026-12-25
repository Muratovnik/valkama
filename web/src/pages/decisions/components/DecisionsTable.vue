<script setup lang="ts">
/**
 * The decisions of the page's view as one table that fills the section (`SectionTable`): when,
 * the card, what was decided and why, under its participation point, and the session that decided,
 * newest first.
 * Its frame holds the rest of the window under the bar and scrolls inside itself, so a long
 * period of a thousand decisions is read in the table while the bar stays above it. It begins
 * with the first thirty of its order (`FIRST`), the rest a press away after them. Each
 * column's heading sorts by it: the moment newest first, words A to Z first.
 *
 * Where its columns do not fit the frame, at any width, a decision stands as a block of its own
 * (`stack`): when on its first line, the card under it, what was decided and the session.
 *
 * What was decided is in the point's name already where an agent cancelled work or closed a goal,
 * so the row says why instead, and that no reason was recorded where none was; a cancel made after
 * the owner's answer says so under it. A condition changed without a reason says that too.
 *
 * The group in the bar counts the view, so the table says over itself only that it does not hold
 * all of it: the newest of more decisions than the page reads (`MOST`), or what a failed read left.
 * For a reader who hears the table change the line says the count, and how far the read is while
 * more pages come (`reading`).
 *
 * The card number opens the card's overview, and the moment opens that exact event.
 * A press with a modifier or the middle button is the browser's, as for any link. Each row carries
 * its event's id (`data-event`), the hook a reader of the page selects a row by.
 */
import { computed, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { MOST } from '@/pages/decisions/composables/useDecisionsRead.ts'

import SectionTable from '@/widgets/section-table/components/SectionTable.vue'
import { useColumnSort } from '@/widgets/section-table/composables/useColumnSort.ts'

import { vWorkItemTitle } from '@/entities/work-item/components/workItemTitle.ts'

import type { Decision } from '@/shared/api/decisionsApi.ts'
import { REASONED_POINTS } from '@/shared/api/planningDecisionPoints.ts'
import type { DecisionPoint } from '@/shared/api/planningDecisionPoints.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import { takeLinkPress } from '@/shared/lib/linkPress.ts'
import { useReferenceLinks } from '@/shared/lib/referenceLinks.ts'
import { parseRichInline } from '@/shared/lib/richText.ts'
import type { RichInline } from '@/shared/lib/richText.ts'
import { useSessionNames } from '@/shared/lib/sessionNames.ts'
import { useComposedText } from '@/shared/lib/useComposedText.ts'
import { useFirstRows } from '@/shared/lib/useFirstRows.ts'
import { useMoment } from '@/shared/lib/useMoment.ts'
import RichInlines from '@/shared/ui/RichInlines.vue'
import SessionLink from '@/shared/ui/SessionLink.vue'

const props = withDefaults(
  defineProps<{
    items: readonly Decision[]
    /** More pages are still being read. */
    reading: boolean
    received: number
    /** How many decisions the view holds in all. */
    total: number
    eventRoute?: (decision: Decision) => PlatformRoute | null
  }>(),
  { eventRoute: undefined },
)
const emit = defineEmits<{ go: [route: PlatformRoute] }>()

const { locale, n, t } = useI18n()

const moment = useMoment()
const { holderName } = useSessionNames()
const resolve = useReferenceLinks()
/** What was decided in the reader's language, from the key it was composed of. */
const composed = useComposedText()

/** How many decisions stand before the rest are asked for: some three screens of them. */
const FIRST = 30

const COLUMNS = ['at', 'item', 'what', 'session'] as const
type Column = (typeof COLUMNS)[number]
const HEADINGS: Record<Column, string> = {
  at: 'decisions.table.when',
  item: 'decisions.table.item',
  session: 'decisions.table.session',
  what: 'decisions.table.what',
}

const pointWords = (decision: Decision) => t(`decisionPoints.${decision.point}`)

const reasoned = new Set<DecisionPoint>(REASONED_POINTS)
/** What the row says of the decision: why, where its point already says what. */
const said = (decision: Decision) =>
  reasoned.has(decision.point) ? (decision.reason ?? '') : composed.what(decision)

/** Whether the decision needed a reason and has none on record. */
function unexplained(decision: Decision): boolean {
  if (reasoned.has(decision.point)) return decision.reason === null
  const message = decision.what_message
  if (message?.key !== 'steps') return false
  // A step whose wording was only made clearer needs no reason.
  const { changes, reason } = message.values
  return reason === null && changes.some(({ change }) => change !== 'clarified')
}

function byAnswer(decision: Decision): boolean {
  const message = decision.what_message
  return message?.key === 'cancelled' && message.values.question !== null
}

const { sort, sortBy, lines, marks } = useColumnSort({
  columns: () => COLUMNS.map((key) => ({ key, ascendingFirst: key !== 'at' })),
  first: () => 'at',
  lines: () => props.items,
  locale: () => locale.value,
  value: (decision, column) => {
    if (column === 'at') return Date.parse(decision.at)
    if (column === 'item') return decision.item.reference
    if (column === 'session') return holderName(decision.session)
    return said(decision)
  },
})

const columns = computed(() => COLUMNS.map((key) => ({ key, text: t(HEADINGS[key]) })))
const sortWords = (column: string) => t('decisions.table.sortBy', { column })
const emptyWords = computed(() => ({ empty: t('decisions.empty') }))
const holds = computed(() => [props.items])

function decisionText(nodes: RichInline[], overview?: string): RichInline[] {
  if (!overview) return nodes
  return nodes.map((node) => {
    if ('children' in node) return { ...node, children: decisionText(node.children, overview) }
    if (
      node.kind === 'reference' &&
      node.reference.kind === 'work-item' &&
      !node.caption &&
      resolve(node.reference)?.href === overview
    )
      return { kind: node.code ? 'code' : 'text', text: node.reference.value }
    return node
  })
}

const root = useTemplateRef<InstanceType<typeof SectionTable>>('root')
const { folded, showAll, shown } = useFirstRows(
  () => lines.value,
  () => FIRST,
  (at) => root.value?.$el.querySelectorAll('[data-event]')[at],
)
const more = computed(() => (folded.value ? lines.value.length : undefined))

/** Each row as it is drawn: the moment, the point, the card's link, the session. */
const rows = computed(() =>
  shown.value.map((decision) => {
    const eventRoute = props.eventRoute?.(decision)
    const link = resolve({ kind: 'work-item', value: decision.item.reference })
    return {
      decision,
      at: moment(decision.at),
      point: pointWords(decision),
      what: decisionText(parseRichInline(said(decision)), link?.href),
      unexplained: unexplained(decision),
      byAnswer: byAnswer(decision),
      link,
      eventRoute,
      eventHref: eventRoute ? serializePlatformRoute(eventRoute) : null,
    }
  }),
)

/** The count over the table, and how far the read is while pages are still on their way. */
const counts = computed(() => {
  const shown = props.items.length
  if (props.reading)
    return t('decisions.table.reading', { count: n(props.received), total: n(props.total) })
  const count = t('decisions.table.count', { count: n(props.total) }, props.total)
  return props.total > shown
    ? `${count} · ${t('decisions.table.most', { count: n(Math.min(shown, MOST)), total: n(props.total) })}`
    : count
})

/** Whether the table holds, or is still to hold, less than the group's count in the bar says. */
const partial = computed(
  () => props.total > MOST || (!props.reading && props.total > props.items.length),
)

const chronological = computed(() => sort.value.column === 'at')

function follow(row: (typeof rows.value)[number], event: MouseEvent) {
  const link = row.link
  if (link && takeLinkPress(event)) link.open()
}

function followEvent(route: PlatformRoute | null | undefined, event: MouseEvent) {
  if (route && takeLinkPress(event)) emit('go', route)
}
</script>

<template>
  <SectionTable
    ref="root"
    class="decisions-table"
    :columns="columns"
    :empty="!items.length"
    :empty-words="emptyWords"
    :holds="holds"
    :label="t('decisions.table.label')"
    :marks="marks"
    :more="more"
    :sort-words="sortWords"
    stack
    @more="showAll"
    @sort="sortBy"
  >
    <template #head>
      <p
        class="decisions-table-count"
        role="status"
        :class="{ 'visually-hidden': !partial }"
      >
        {{ counts }}
      </p>
    </template>
    <template #rows>
      <tr
        v-for="row in rows"
        :key="row.decision.event_id"
        class="row-state tabular cells"
        tabindex="-1"
        :class="{ chronological }"
        :data-event="row.decision.event_id"
      >
        <td class="chart-cell chart-name decisions-at">
          <a
            v-if="row.eventHref"
            class="chart-press"
            :href="row.eventHref"
            :aria-label="
              t('decisions.table.eventFor', { reference: row.decision.item.reference, at: row.at })
            "
            @click="(event) => followEvent(row.eventRoute, event)"
            @auxclick="(event) => followEvent(row.eventRoute, event)"
            ><time :datetime="row.decision.at">{{ row.at }}</time></a
          >
          <time
            v-else
            :datetime="row.decision.at"
            >{{ row.at }}</time
          >
        </td>
        <th
          scope="row"
          class="chart-cell decisions-item"
        >
          <a
            v-if="row.link?.href"
            class="chart-press"
            :href="row.link.href"
            :aria-label="t('decisions.table.open', { reference: row.decision.item.reference })"
            @click="(event) => follow(row, event)"
            @auxclick="(event) => follow(row, event)"
            >{{ row.decision.item.reference }}</a
          >
          <template v-else>{{ row.decision.item.reference }}</template>
          <span
            v-work-item-title="row.decision.item.title"
            class="chart-detail"
          />
        </th>
        <td class="chart-cell decisions-what">
          <span
            class="chart-detail decisions-point"
            data-part="point"
            >{{ `${row.point} ` }}</span
          >
          <RichInlines :nodes="row.what" />
          <span
            v-if="row.unexplained"
            class="chart-detail"
            data-part="no-reason"
            >{{ ` ${t('decisions.table.noReason')}` }}</span
          >
          <span
            v-if="row.byAnswer"
            class="chart-detail"
            data-part="by-answer"
            >{{ ` ${t('decisions.table.byAnswer')}` }}</span
          >
        </td>
        <td class="chart-cell decisions-session">
          <SessionLink
            :session="row.decision.session_id"
            :fallback="holderName(row.decision.session)"
          />
        </td>
      </tr>
    </template>
  </SectionTable>
</template>

<style scoped src="@/shared/ui/chartTable.css"></style>

<style scoped src="@/shared/ui/rowStates.css"></style>

<style scoped>
/* The count over the frame, and the frame in the rest of the table's height, which the page's
   layout gives it: the frame is held by that, not by a guess at what stands over it in the
   window, which a bar of two rows on a phone made too small. */
.decisions-table {
  --size-section-table-over: 0rem;

  grid-template-rows: auto minmax(0, 1fr);
}

.decisions-table-count {
  min-block-size: 1lh;
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.decisions-at {
  white-space: nowrap;
}

/* The point stands over what was decided, on a line of its own. */
.decisions-point {
  display: block;
}

.decisions-session {
  min-inline-size: 9rem;
}

/* A record's words wrap in every column. */
.decisions-table .chart-cell {
  vertical-align: top;
  font: var(--font-detail);
}

/* Anchor the guide to the date in columns and to the whole record in a stack.
   Keep its gutter when sorting by another field, but do not imply a chronology. */
.decisions-table .chart-cell.decisions-at {
  padding-inline-start: var(--space-6);
  font-variant-numeric: tabular-nums;

  .chronological & {
    --moment: calc(var(--space-2) + 0.5lh);

    &::before,
    &::after {
      content: '';
      position: absolute;
      inset-inline-start: var(--space-2);
      transform: translateX(-50%);
      pointer-events: none;
    }

    &::before {
      inset-block: 0;
      width: 2px;
      background: var(--color-rule-strong);
    }

    &::after {
      inset-block-start: calc(var(--moment) - var(--space-1));
      width: var(--space-2);
      height: var(--space-2);
      background: var(--color-accent);
      border-radius: 50%;
    }

    @media (forced-colors: active) {
      &::before,
      &::after {
        background: CanvasText;
        forced-color-adjust: none;
      }
    }
  }
}

.decisions-table .chronological:first-child .chart-cell.decisions-at::before {
  inset-block-start: var(--moment);
}

.decisions-table .chronological:last-child .chart-cell.decisions-at::before {
  inset-block-end: calc(100% - var(--moment));
}

.decisions-item {
  min-inline-size: 12rem;
  color: var(--color-text);
  font: inherit;
  text-align: start;
}

.decisions-what {
  min-inline-size: 16rem;
  color: var(--color-text);
  overflow-wrap: anywhere;
}

/* Stacked, where the columns do not fit (`SectionTable`'s `stack`): the moment, the card, what was
   decided and the session, each on a line of its own. */
.decisions-table[data-fit='stack'] {
  & .row-state.tabular {
    padding-inline-start: var(--space-6);
  }

  & .chart-cell.decisions-at {
    position: static;
    padding: 0;
  }

  /* An executor name can be one long identifier. Even one such cell used to set
     the width of every record and push the last sort buttons out of the frame. */
  & .decisions-session {
    min-inline-size: 0;
    overflow-wrap: anywhere;
  }

  & :is(.decisions-item, .decisions-what) {
    flex-basis: 100%;
  }
}
</style>
