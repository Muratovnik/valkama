<script setup lang="ts">
/**
 * The panel of the context composition: what the period's requests held in their context, by
 * class and by source, laid out as a dimension's section is. Its heading with the scope beside it
 * and the caveats of the split once in its «ⓘ»; the period's tokens and cost; the classes ranked by
 * tokens (`RankedBars`), as a ring (`DonutChart`) or as a table (`RankedBarsTable`), «Not
 * attributed» closing them by its figure; and under them the table of classes and sources as a
 * tree (`SectionTable` `tree`, `TreeRowLead`, `useFoldedTree`, `useListKeys`), sorted per parent
 * by its headings (`useColumnSort`), the cost first, the names' heading by the name a row shows.
 *
 * The table has six columns: the name, the cost, what the source added, the cache reads, the
 * cache writes and the input read anew. No column is ever hidden: where they do not fit, the table
 * scrolls sideways in its frame with the names held at its start (`least` off, as
 * `SpendingTable`). What the model answered and how many calls brought a source stand under its
 * name, as the owner chose. «Not attributed» is the last row whatever the sort, its reasons in its
 * hint, and the total stands at the frame's foot. A row's hint says how much of it is measured.
 *
 * A skill's row says under its name, on a line apart from the row's own calls, what requests cost
 * while it ran, outside every sum; under the
 * skill listing, a third level gives each skill's share of the list, computed when it is read.
 * The rows a turn still running wrote say «running», and the section help explains why the session
 * is still open; while reading the runs again has not come to the end, a note says how far it
 * has come and «Not attributed» says why it holds the rest.
 *
 * It draws the page's context read (`useContextRead`), which the page asks for the rail's tile
 * too: its heading and «ⓘ» stand from the first moment, and its first wait, a first read that
 * failed, a period with no end and one that held no context stand under them in the product's
 * shared state panel. While it is read again the answer on show stays; a read again that failed
 * keeps it, and the bar says so with the page's own (`usePanelPartFailed`). A read of another
 * period or filter dims the answer on show while it is read, as the other sections dim a new view.
 * Each opening is counted (`context_open`).
 *
 * What a reader of the page selects it by: each row of the table is `data-role` (`class`,
 * `source`, `listing`, `share`, `rest`, `unattributed`) with `data-klass`, its class; a figure is
 * `data-figure`, its column. The name carries the row's token count and share of the period
 * (`data-part="tokens"`). The ring lists each folded class under `data-member`.
 * What a row says under its name is `data-part="detail"`, and
 * a skill's window `data-part="window"`; the notes are
 * `data-note` (`partial`). Open-session details belong in the section help.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import AnalyticsMetricGroup from '@/pages/analytics/components/AnalyticsMetricGroup.vue'
import ChartSection from '@/pages/analytics/components/ChartSection.vue'
import ContextSkillProfile from '@/pages/analytics/components/ContextSkillProfile.vue'
import ContextSkillWatch from '@/pages/analytics/components/ContextSkillWatch.vue'
import PanelLevel from '@/pages/analytics/components/PanelLevel.vue'
import SectionScope from '@/pages/analytics/components/SectionScope.vue'
import SpendingTableLink from '@/pages/analytics/components/SpendingTableLink.vue'
import type { ContextRead } from '@/pages/analytics/composables/useContextRead.ts'
import { useContextWords } from '@/pages/analytics/composables/useContextWords.ts'
import { useAnewDimmed, usePanelPartFailed } from '@/pages/analytics/composables/useReadStanding.ts'
import { useSpendingWords } from '@/pages/analytics/composables/useSpendingWords.ts'
import { contextComposition, dollars } from '@/pages/analytics/utils/contextLines.ts'
import type { ContextFigures, ContextLine } from '@/pages/analytics/utils/contextLines.ts'

import SectionTable from '@/widgets/section-table/components/SectionTable.vue'
import { useColumnSort } from '@/widgets/section-table/composables/useColumnSort.ts'
import { useUsageWords } from '@/widgets/work-item-inspector/utils/useUsageWords.ts'

import type { ContextUsage } from '@/shared/api/analyticsContextApi.ts'
import { reportAnalyticsUse } from '@/shared/api/analyticsUses.ts'
import { uiDegraded, uiEmpty, uiError, uiLoading, uiReady } from '@/shared/api/platformUiState.ts'
import type { PlatformUiState } from '@/shared/api/platformUiState.ts'
import { rankSlots } from '@/shared/lib/seriesColors.ts'
import { treeRowAttrs } from '@/shared/lib/treeRows.ts'
import { useFoldedTree } from '@/shared/lib/useFoldedTree.ts'
import type { RankedRow, RankedWords } from '@/shared/ui/chartGeometry.ts'
import DonutChart from '@/shared/ui/DonutChart.vue'
import type { DonutWords } from '@/shared/ui/DonutChart.vue'
import MiniShareBar from '@/shared/ui/MiniShareBar.vue'
import PlatformStatePanel from '@/shared/ui/PlatformStatePanel.vue'
import RankedBars from '@/shared/ui/RankedBars.vue'
import RankedBarsTable from '@/shared/ui/RankedBarsTable.vue'
import { vSlashBreaks } from '@/shared/ui/slashBreaks.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import TreeRowLead from '@/shared/ui/TreeRowLead.vue'
import { useListKeys } from '@/shared/ui/useListKeys.ts'

const props = defineProps<{
  /** Whether a read of another view is under way while this one stays drawn. */
  anew: boolean
  /** What an empty period suggests, as the page's empty view says it. */
  emptyDescription: string
  read: ContextRead
  projectId?: string | null
}>()
const emit = defineEmits<{ retry: [] }>()
const selectedProject = computed(() => props.projectId ?? '')

// Once per opening: the page sets this panel up each time its section is shown.
reportAnalyticsUse('context_open')

const { className, name, isCode, reason, t } = useContextWords()
const { locale } = useI18n()
const words = useSpendingWords()
const usageWords = useUsageWords()

/** Dimmed while another view's read is under way (`readPending.css`). */
const pending = useAnewDimmed({ anew: computed(() => props.anew) })
const failedAgain = computed(() => props.read.status === 'ready' && props.read.failedAgain)
usePanelPartFailed(() => failedAgain.value)

const state = computed<PlatformUiState<ContextUsage>>(() => {
  const read = props.read
  if (read.status === 'loading') return uiLoading()
  if (read.status === 'failed') return uiError('analytics.context.failed')
  if (read.status === 'no-period') return uiEmpty('analytics.period.choose')
  if (!read.usage.rows.length) return uiEmpty('analytics.empty.title')
  return read.refreshing ? uiDegraded(read.usage, read.readAt) : uiReady(read.usage)
})

const usage = computed(() => (props.read.status === 'ready' ? props.read.usage : null))
const composition = computed(() => (usage.value ? contextComposition(usage.value) : null))

const ABSENT = '—'
const tokens = (count: number) => (count > 0 ? words.scale('tokens', count) : ABSENT)
const counted = (value: number) => new Intl.NumberFormat(locale.value).format(value)
const cost = (figures: ContextFigures) => usageWords.cost(dollars(figures)) || ABSENT

/* «Not attributed» has one name, its class's; the rows and the note that name it take it from
   there. A caveat fills nothing in (`analyticsWords.test.ts`), so the «ⓘ» names it as written. */
const unattributedName = computed(() => className('unattributed'))

const about = computed(() => [
  ...['basis', 'share', 'window', 'listing', 'unattributed', 'cost'].map((key) =>
    t(`analytics.context.about.${key}`),
  ),
  ...(composition.value?.running ? [t('analytics.context.provisional')] : []),
])

/** How far reading the runs again has come, while some still wait. */
const partialNote = computed(() => {
  const reread = composition.value?.reread
  return reread === null || reread === undefined
    ? ''
    : t('analytics.context.partial', {
        share: words.share(reread),
        unattributed: unattributedName.value,
      })
})

const costLabel = computed(() =>
  composition.value?.total.micro != null && usage.value?.rows.some((row) => row.unpriced_tokens > 0)
    ? t('analytics.figures.partialCost')
    : t('analytics.context.cost'),
)
const periodFigures = computed(() => {
  const total = composition.value?.total
  return total
    ? [
        { key: 'tokens', name: t('analytics.context.tokens'), text: counted(total.tokens) },
        {
          key: 'appended',
          name: t('analytics.context.added'),
          text: counted(total.appended),
          detail: t('analytics.context.addedDetail'),
        },
        { key: 'cost', name: costLabel.value, text: cost(total) },
      ]
    : []
})

const totalTokens = computed(() => composition.value?.total.tokens ?? 0)
const shareOf = (value: number) => (totalTokens.value > 0 ? value / totalTokens.value : null)
const withPeriodShare = (value: number) => words.withShare(counted(value), shareOf(value))

/* The ranked classes: each class by its tokens with its share, «Not attributed» by its figure. */
const barsTitle = computed(() => t('analytics.context.bars'))
const slots = computed(() => rankSlots(composition.value?.classes.map((line) => line.klass) ?? []))
const slotOf = (klass: string) =>
  klass === 'unattributed' ? 'apart' : (slots.value.get(klass) ?? 'other')
const barRows = computed<RankedRow[]>(() => {
  const found = composition.value
  if (!found) return []
  const apart = found.unattributed.figures
  return [
    ...found.classes.map((line) => ({
      key: line.klass,
      label: name(line),
      value: line.figures.tokens,
      valueText: withPeriodShare(line.figures.tokens),
      kind: 'category' as const,
      slot: slotOf(line.klass),
    })),
    ...(apart.tokens > 0
      ? [
          {
            key: 'unattributed',
            label: unattributedName.value,
            value: apart.tokens,
            valueText: withPeriodShare(apart.tokens),
            kind: 'unknown' as const,
            slot: slotOf('unattributed'),
          },
        ]
      : []),
  ]
})
// The ring's legend supplies its own shares. All three views include unattributed tokens.
const ringRows = computed(() =>
  barRows.value.map((row) => ({
    ...row,
    valueText: counted(row.value),
  })),
)
const ringWords = computed<DonutWords>(() => ({
  empty: t('analytics.bars.empty'),
  rest: (count) => t('analytics.values.other', { count }, count),
}))
const barWords = computed<RankedWords>(() => ({
  category: t('analytics.context.klass'),
  value: words.measure('tokens'),
  empty: t('analytics.bars.empty'),
}))

/*
 * The table's six columns, a figure each but the names': the cost first, the column the rows sort
 * by and the one a reader reads them for, then what the source added and its token kinds, the
 * cache reads first, the largest.
 */
const COLUMNS = ['source', 'cost', 'appended', 'read', 'write', 'anew'] as const
type Column = (typeof COLUMNS)[number]
const FIGURES = COLUMNS.slice(1)
/** The deepest depth of the tree: a class, its source, a skill's share of the list. */
const DEEPEST = 2

const columns = computed(() =>
  COLUMNS.map((key) => ({
    key,
    text: t(`analytics.context.heads.${key}`),
    numeric: key !== 'source',
  })),
)
const figureOf = (figures: ContextFigures, column: Column): number | null => {
  if (column === 'source') return null
  if (column === 'cost') return figures.micro
  return figures[column]
}
const cellText = (figures: ContextFigures, column: Column) =>
  column === 'cost' ? cost(figures) : tokens(figureOf(figures, column) ?? 0)
const cellsOf = (figures: ContextFigures) =>
  FIGURES.map((key) => ({ key, text: cellText(figures, key) }))

/* The rows of the tree, in the answer's order until a heading sorts them; the names' heading
   sorts them by the name each row shows, among the rows of its own parent (`useFoldedTree`). */
const treeLines = computed(() => composition.value?.lines ?? [])
const {
  sortBy,
  lines: sorted,
  marks,
} = useColumnSort({
  columns: () => COLUMNS.map((key) => ({ key, ascendingFirst: key === 'source' })),
  first: () => 'cost',
  lines: () => treeLines.value,
  locale: () => locale.value,
  value: (line: ContextLine, column) =>
    column === 'source' ? name(line) : figureOf(line.figures, column as Column),
})
/** The rest of the skill list closes its level, as «Other» closes a ranked list. */
const ordered = computed(() => [
  ...sorted.value.filter((line) => line.role !== 'rest'),
  ...sorted.value.filter((line) => line.role === 'rest'),
])
const place = computed(() => new Map(ordered.value.map((line, at) => [line.id, at])))
const parents = computed(() => new Set(treeLines.value.map((line) => line.parentId)))
const tree = useFoldedTree<ContextLine>({
  items: () => ordered.value,
  order: () => {
    const at = place.value
    return (left, right) => (at.get(left.id) ?? 0) - (at.get(right.id) ?? 0)
  },
  source: {
    id: (line) => line.id,
    isContainer: (line) => parents.value.has(line.id),
    isOpen: () => false,
    parentId: (line) => line.parentId,
  },
  space: () => 'analytics-context',
})

/** How much of a row is measured, in its hint; a row of no tokens has none. */
function measuredHint(figures: ContextFigures): string | undefined {
  const estimated = figures.tokens > 0 ? Math.min(figures.estimated / figures.tokens, 1) : null
  return estimated === null
    ? undefined
    : t('analytics.context.measured', {
        measured: words.share(1 - estimated),
        estimated: words.share(estimated),
      })
}

/**
 * What a row says of itself under its name: on the skill list, that its split by skill is computed
 * when read, and on each share under it, its part of the list; the calls that brought a source and
 * what the model answered; and the mark of a turn still running.
 */
function detailOf(line: ContextLine) {
  const parts = line.role === 'class' ? [] : [className(line.klass)]
  const { figures } = line
  if (line.role === 'listing') parts.push(t('analytics.context.listingSplit'))
  if ((line.role === 'share' || line.role === 'rest') && line.share !== null)
    parts.push(t('analytics.context.ofListing', { share: words.share(line.share) }))
  if (line.role !== 'class' && figures.calls)
    parts.push(t('analytics.context.calls', { count: counted(figures.calls) }))
  if (figures.output > 0)
    parts.push(t('analytics.context.output', { tokens: tokens(figures.output) }))
  if (figures.running) parts.push(t('analytics.context.running'))
  return parts.join(' · ')
}

/**
 * What requests cost while a skill ran, on a line of its own under the row's own words, which
 * says whose figures they are: outside every sum, and with requests of its own, so the row's
 * calls joined onto it read as the window's.
 */
const windowOf = (line: ContextLine) =>
  line.window
    ? t('analytics.context.window', { tokens: tokens(line.window.tokens), cost: cost(line.window) })
    : ''

/**
 * A subject as the client wrote it breaks first after its separators (`vSlashBreaks`):
 * `mcp:` `playwright/` `browser_`. A tool's name after its `/` is one run of words joined by `_`,
 * wider than the names' column on a phone, and broken anywhere it would break inside a word. A
 * name in the product's words breaks between them, as the directive's `/` alone leaves it.
 */
const CODE_BREAKS = ':/_'

/** Every level uses the period as its denominator, even where a skill also names its share
 * of the listing. The request windows overlap and never enter that denominator. */
function amountOf(klass: string, figures: ContextFigures) {
  const ratio = shareOf(figures.tokens)
  if (ratio === null || figures.tokens <= 0) return null
  return {
    text: withPeriodShare(figures.tokens),
    parts: [{ key: klass, share: ratio, slot: slotOf(klass) }],
  }
}

const rows = computed(() =>
  tree.rows.value.map((row) => {
    const line = row.item
    const named = name(line)
    const code = isCode(line)
    return {
      row,
      line,
      name: named,
      amount: amountOf(line.klass, line.figures),
      breaks: code ? CODE_BREAKS : '/',
      code,
      detail: detailOf(line),
      window: windowOf(line),
      hint: measuredHint(line.figures),
      /** The steps the row stands short of the deepest level (`--context-rise`). */
      rise: DEEPEST - Math.min(row.depth, DEEPEST),
      cells: cellsOf(line.figures),
    }
  }),
)
const unattributed = computed(() => {
  const found = composition.value
  if (!found) return null
  const apart = found.unattributed
  return {
    name: unattributedName.value,
    amount: amountOf('unattributed', apart.figures),
    hint: apart.reasons.map((one) => `${reason(one.reason)}: ${tokens(one.tokens)}`).join(' · '),
    detail: found.reread === null ? '' : reason('not_reread'),
    cells: cellsOf(apart.figures),
  }
})
const totals = computed(() => (composition.value ? cellsOf(composition.value.total) : []))

const tableLabel = computed(() => t('analytics.context.table'))
const sortWords = (column: string) => t('analytics.context.sortBy', { column })
const holds = computed(() => [rows.value])

const root = ref<HTMLElement | null>(null)
const keys = useListKeys(
  root,
  () => ({
    count: () => rows.value.length,
    heightAt: (index) =>
      root.value?.querySelector<HTMLElement>(`tbody tr:nth-child(${index + 1})`)?.offsetHeight ?? 0,
    idAt: (index) => rows.value[index]?.row.id,
    placeOf: tree.placeOf,
    reveal: () => false,
  }),
  () => {},
  { kind: 'row', tree },
)
const { tabStop, toggle } = keys

const table = ref<InstanceType<typeof SectionTable> | null>(null)
const showTable = () => table.value?.reveal()
</script>

<template>
  <div
    ref="root"
    class="context-panel"
  >
    <PanelLevel
      level="section"
      as="div"
      :class="{ 'read-pending': pending }"
      :title="t('analytics.context.section')"
      :about="about"
    >
      <template #beside>
        <SectionScope />
      </template>
      <ContextSkillWatch
        :read="read"
        :anew="anew"
      />
      <ContextSkillProfile
        :key="selectedProject"
        :project="selectedProject"
        :read="read"
        :anew="anew"
      />
      <PlatformStatePanel
        :state="state"
        :empty-description="emptyDescription"
        @retry="emit('retry')"
      >
        <template #default>
          <PanelLevel
            v-if="composition"
            level="group"
            as="div"
          >
            <p
              v-if="partialNote"
              class="context-note"
              data-note="partial"
            >
              {{ partialNote }}
            </p>
            <AnalyticsMetricGroup
              class="context-figures"
              :figures="periodFigures"
            />
          </PanelLevel>
          <PanelLevel
            class="context-wide"
            level="group"
            as="div"
          >
            <SpendingTableLink
              class="context-to-table"
              @press="showTable"
            >
              {{ t('analytics.panel.table.toTable') }}
            </SpendingTableLink>
            <ChartSection
              class="context-bars"
              :title="barsTitle"
              :views="['bars', 'ring']"
            >
              <template #chart="{ view }">
                <DonutChart
                  v-if="view === 'ring'"
                  class="context-ring"
                  :label="barsTitle"
                  :rows="ringRows"
                  :words="ringWords"
                  :format-value="counted"
                  :format-part="words.share"
                  :format-share="words.markShare"
                >
                  <template #rest="{ members, label }">
                    <dl
                      class="context-rest"
                      :aria-label="label"
                    >
                      <div
                        v-for="member in members"
                        :key="member.key"
                        class="context-member"
                        :data-member="member.key"
                      >
                        <dt>{{ member.label }}</dt>
                        <dd class="context-member-value">{{ withPeriodShare(member.value) }}</dd>
                      </div>
                    </dl>
                  </template>
                </DonutChart>
                <RankedBars
                  v-else
                  class="context-ranked"
                  :label="barsTitle"
                  :rows="barRows"
                  :whole="totalTokens"
                  :words="barWords"
                />
              </template>
              <template #table>
                <RankedBarsTable
                  class="context-ranked"
                  :label="barsTitle"
                  :rows="barRows"
                  :words="barWords"
                />
              </template>
            </ChartSection>
          </PanelLevel>
          <SectionTable
            ref="table"
            class="context-table"
            :columns="columns"
            :empty="!rows.length && !unattributed"
            :empty-words="{ empty: t('analytics.bars.empty') }"
            :holds="holds"
            :label="tableLabel"
            :least="false"
            :marks="marks"
            :sort-words="sortWords"
            tree
            @sort="sortBy"
          >
            <template #head>
              <PanelLevel
                class="context-table-title"
                level="block"
                as="div"
                :title="tableLabel"
              >
                <template #beside>
                  <span class="context-basis">{{ t('analytics.context.tokenBasis') }}</span>
                </template>
              </PanelLevel>
            </template>
            <template #rows>
              <tr
                v-for="item in rows"
                :key="item.row.id"
                class="row-state tabular context-row"
                v-bind="treeRowAttrs(item.row)"
                :data-id="item.row.id"
                :data-role="item.line.role"
                :data-klass="item.line.klass"
                :tabindex="tabStop(item.row.id)"
              >
                <th
                  scope="row"
                  class="chart-cell chart-name context-name"
                  tabindex="-1"
                >
                  <span class="context-name-line">
                    <TreeRowLead
                      :depth="item.row.depth"
                      :expanded="item.row.expanded"
                      :levels="3"
                      :name="item.name"
                      @toggle="toggle(item.row.id)"
                    />
                    <span
                      class="context-name-words"
                      :style="{ '--context-rise': item.rise }"
                    >
                      <span class="context-label-line">
                        <span
                          v-slash-breaks:[item.breaks]="item.name"
                          v-tooltip.detail="item.hint"
                          class="context-label"
                          data-part="name"
                          :class="{ 'context-code': item.code }"
                        />
                        <span
                          v-if="item.amount"
                          data-part="tokens"
                          class="context-amount"
                        >
                          <span class="context-total-part">{{ item.amount.text }}</span>
                          <MiniShareBar
                            class="context-meter"
                            aria-hidden="true"
                            :label="item.amount.text"
                            :parts="item.amount.parts"
                          />
                        </span>
                      </span>
                      <span
                        v-if="item.detail"
                        class="chart-detail context-detail"
                        data-part="detail"
                        >{{ item.detail }}</span
                      >
                      <span
                        v-if="item.window"
                        class="chart-detail context-detail"
                        data-part="window"
                        >{{ item.window }}</span
                      >
                    </span>
                  </span>
                </th>
                <td
                  v-for="cell in item.cells"
                  :key="cell.key"
                  class="chart-cell"
                  data-numeric="true"
                  tabindex="-1"
                  :data-figure="cell.key"
                >
                  {{ cell.text }}
                </td>
              </tr>
              <tr
                v-if="unattributed"
                class="row-state tabular context-row context-unattributed"
                data-role="unattributed"
                data-klass="unattributed"
              >
                <th
                  scope="row"
                  class="chart-cell chart-name context-name"
                >
                  <span class="context-name-line">
                    <TreeRowLead
                      :depth="0"
                      :expanded="null"
                      :levels="3"
                      :name="unattributed.name"
                    />
                    <span
                      class="context-name-words"
                      :style="{ '--context-rise': DEEPEST }"
                    >
                      <span class="context-label-line">
                        <span
                          v-tooltip.detail="unattributed.hint"
                          class="context-label"
                          data-part="name"
                          >{{ unattributed.name }}</span
                        >
                        <span
                          v-if="unattributed.amount"
                          data-part="tokens"
                          class="context-amount"
                        >
                          <span class="context-total-part">{{ unattributed.amount.text }}</span>
                          <MiniShareBar
                            class="context-meter"
                            aria-hidden="true"
                            :label="unattributed.amount.text"
                            :parts="unattributed.amount.parts"
                          />
                        </span>
                      </span>
                      <span
                        v-if="unattributed.detail"
                        class="chart-detail context-detail"
                        data-part="detail"
                        >{{ unattributed.detail }}</span
                      >
                    </span>
                  </span>
                </th>
                <td
                  v-for="cell in unattributed.cells"
                  :key="cell.key"
                  class="chart-cell"
                  data-numeric="true"
                  :data-figure="cell.key"
                >
                  {{ cell.text }}
                </td>
              </tr>
            </template>
            <template #foot>
              <tfoot class="context-totals">
                <tr
                  class="context-total"
                  data-role="total"
                >
                  <th
                    scope="row"
                    class="chart-cell chart-name"
                  >
                    {{ t('analytics.context.total') }}
                  </th>
                  <td
                    v-for="cell in totals"
                    :key="cell.key"
                    class="chart-cell"
                    data-numeric="true"
                    :data-figure="cell.key"
                  >
                    {{ cell.text }}
                  </td>
                </tr>
              </tfoot>
            </template>
          </SectionTable>
        </template>
      </PlatformStatePanel>
    </PanelLevel>
  </div>
</template>

<style scoped src="@/shared/ui/chartTable.css"></style>

<style scoped src="@/shared/ui/rowStates.css"></style>

<style scoped src="@/pages/analytics/components/readPending.css"></style>

<style scoped>
/* The section's parts one under the next, in the panel's one scroll, as a dimension's section. */
.context-panel {
  min-width: 0;
  container-type: inline-size;
}

/* What the section says before its figures, in the text's ink, as the pauses' note. */
.context-note {
  margin: 0;
  color: var(--color-text);
  font: var(--font-detail);
}

.context-figures {
  --metric-column-min: 12rem;
}

.context-ring {
  max-inline-size: 37rem;
}

.context-ranked {
  max-inline-size: 45rem;
}

.context-rest {
  display: grid;
  gap: var(--space-1);
  min-width: 0;
  padding-inline-start: var(--space-3);
  margin: 0 0 0 var(--space-1);
  border-inline-start: 1px solid var(--color-rule);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}

.context-member {
  display: flex;
  flex-wrap: wrap;
  gap: 0 var(--space-3);
  align-items: baseline;
}

.context-member-value {
  margin: 0;
  margin-inline-start: auto;
  color: var(--color-text-muted);
  font-variant-numeric: tabular-nums;
}

/* As the dimension's charts: the air at the sides holds what a chart reaches past its column. */
.context-wide {
  padding-inline: var(--space-2);
  margin-inline: calc(-1 * var(--space-2));
}

.context-to-table {
  justify-self: start;
  margin-inline-start: calc(-1 * var(--space-2));
}

.context-table {
  --size-section-table-over: 13rem;
}

/* The names take what the figures leave, and never less than their indent and words need, as the
   goals' tree (`VolumesGoals`): held at the least of a flat table (`max-inline-size: 0`, as
   `SpendingTable`), a third-level name ran over the cost beside it at 1280 and at 390. */
.chart-cell[data-numeric='true'] {
  inline-size: 1px;
}

.chart-name {
  inline-size: 100%;
}

.context-row > .chart-cell {
  vertical-align: top;
}

.context-row:focus-visible {
  outline: var(--size-focus-ring) solid var(--color-focus-ring);
  outline-offset: -2px;
}

.context-name {
  color: var(--color-text);
  font: inherit;
  text-align: start;
}

.context-name-line {
  display: flex;
  align-items: flex-start;
  min-width: 0;
}

/* The words keep the least every chart table keeps its names, eight of their ems, whatever the
   indent takes; a longer word widens the column, and a table wider than its frame scrolls in it
   with the names held at its start (`chartTable.css`). A shallower row's words also take the
   steps it stands short of the deepest level (`--context-rise`), so every row asks one width of
   the column: kept to their own, the names' column grew 24px with each level opened, from 152 to
   200px at 1280, and every figure moved right under the reader's eye. Where the table would run
   a sliver past its frame, every row's least gives it alike (`chartTableGive.ts`). */
.context-name-words {
  --context-rise: 0;

  display: grid;
  flex: 1;
  min-inline-size: calc(
    8em + var(--context-rise) * var(--space-tree-step) - var(--chart-table-names-give, 0px)
  );
}

/* A narrow page steps the tree by the arrow alone, as a narrow list does (`listRefCell.css`):
   at the full step the names' column took 200px of a 294px frame at 390, and the cost beside it
   stood past the frame's edge. */
@container main (width <= 586px) {
  .context-table {
    --space-tree-step: var(--space-4);
  }
}

/* Prefer the client's separators, but keep an unbroken identifier inside the sticky cell. */
.context-code {
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}

.context-row[data-role='class'] .context-label {
  font-weight: 600;
}

/* Beside the name where room permits, under it on a phone. Keep the table's column minima:
   it is the meter which wraps, never the number breaking across the next column. */
.context-label-line {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-half) var(--space-3);
  align-items: baseline;
  min-inline-size: 0;
}

.context-basis,
.context-amount {
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.context-amount {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-half) var(--space-2);
  align-items: center;
  inline-size: min(100%, 17rem);
  font-variant-numeric: tabular-nums;
  white-space: normal;
}

/* A single part uses just its fraction of the full track. */
.context-meter {
  flex: 1 1 2em;
  background: var(--color-rule);
}

.context-total-part {
  flex: 0 1 10em;
  overflow-wrap: anywhere;
}

.context-detail {
  white-space: normal;
}

/* «Not attributed» closes the rows in the quiet ink of what names no value. */
.context-unattributed .context-label {
  color: var(--color-text-muted);
  font-style: italic;
}

/* The total under the rows, held at the frame's bottom edge (`SectionTable`). */
.context-totals {
  position: sticky;
  inset-block-end: 0;
  z-index: 2;
}

.context-total .chart-cell {
  color: var(--color-text);
  font-weight: 600;
  background: var(--color-chart-table-ground, var(--color-canvas));
  box-shadow: inset 0 1px var(--color-rule);
}
</style>
