<script setup lang="ts">
/** Facts from recorded MCP writes. Each row is one session/item pair, not a usage segment. */
import { computed, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import AnalyticsMetricGroup from '@/pages/analytics/components/AnalyticsMetricGroup.vue'
import PanelLevel from '@/pages/analytics/components/PanelLevel.vue'
import SectionScope from '@/pages/analytics/components/SectionScope.vue'
import { useSpendingWords } from '@/pages/analytics/composables/useSpendingWords.ts'
import { periodBounds } from '@/pages/analytics/utils/analyticsPeriod.ts'

import type { AnalyticsView } from '@/shared/api/analyticsAddress.ts'
import type { UsageDimension } from '@/shared/api/analyticsApi.ts'
import { fetchMcpActivity, unsupportedMcpFilters } from '@/shared/api/analyticsMcpApi.ts'
import type { McpActivity } from '@/shared/api/analyticsMcpApi.ts'
import { uiDegraded, uiError, uiLoading, uiReady } from '@/shared/api/platformUiState.ts'
import { useMoment } from '@/shared/lib/useMoment.ts'
import ChartTable from '@/shared/ui/ChartTable.vue'
import DataEmptyState from '@/shared/ui/DataEmptyState.vue'
import PlatformStatePanel from '@/shared/ui/PlatformStatePanel.vue'
import RichInlines from '@/shared/ui/RichInlines.vue'
import SessionLink from '@/shared/ui/SessionLink.vue'
import VButton from '@/shared/ui/VButton.vue'

const props = defineProps<{
  readable: boolean
  refreshes: number
  view: AnalyticsView
  projectId?: string | null
  space?: string | null
}>()
const emit = defineEmits<{ 'clear-unsupported': [] }>()
const { t, n } = useI18n()
const words = useSpendingWords()
const filters = computed(() => ({
  ...props.view.filters,
  ...(props.projectId ? { project: [props.projectId] } : {}),
}))
const globalSelection = computed(
  () => !props.space && !Object.values(filters.value).some((values) => values?.length),
)
const unsupported = computed(() => unsupportedMcpFilters(filters.value))
const names = computed(() =>
  unsupported.value.map((key) => words.dimension(key as UsageDimension)).join(', '),
)
const reload = ref(0)
const data = shallowRef<McpActivity | null>(null)
const updated = ref('')
const failed = ref(false)
const loading = ref(false)
const noPeriod = ref(false)
const identity = computed(() =>
  JSON.stringify([
    props.readable,
    props.view.period,
    props.view.from,
    props.view.to,
    props.space,
    filters.value,
  ]),
)
watch(
  [identity, () => props.refreshes, reload],
  async ([key], prior, cleanup) => {
    if (key !== prior?.[0]) data.value = null
    failed.value = false
    loading.value = false
    const now = new Date()
    const period = periodBounds(props.view, now)
    // An anonymous read belongs to a minute; include the running minute in a global live preset.
    // Keep the original start when that minute crosses midnight or a new week.
    if (period && globalSelection.value && ['now', 'week', 'weeks4'].includes(props.view.period))
      period.to = new Date(Math.ceil(now.getTime() / 60_000) * 60_000).toISOString()
    noPeriod.value = !period
    if (!props.readable || !period || unsupported.value.length) return
    const ctl = new AbortController()
    cleanup(() => ctl.abort())
    loading.value = true
    try {
      const next = await fetchMcpActivity(
        { ...period, space: props.space, filters: filters.value },
        ctl.signal,
      )
      if (!ctl.signal.aborted) {
        data.value = next
        updated.value = new Date().toISOString()
      }
    } catch {
      if (!ctl.signal.aborted) failed.value = true
    } finally {
      if (!ctl.signal.aborted) loading.value = false
    }
  },
  { immediate: true },
)
const state = computed(() => {
  if (!data.value)
    return failed.value ? uiError<boolean>('mcpActivity.failed') : uiLoading<boolean>()
  if (failed.value || loading.value)
    return uiDegraded(true, updated.value, failed.value ? 'mcpActivity.stale' : undefined)
  return uiReady(true)
})
// Shared zero and scale across tools. The number beside each bar stays the primary value.
const peakWrites = computed(() => {
  let peak = 1
  for (const tool of data.value?.tools ?? []) peak = Math.max(peak, tool.writes)
  return peak
})
const toolWidth = (count: number) => `${(count / peakWrites.value) * 100}%`

const measures = [
  ['writes', 'writes'],
  ['tunnel_writes', 'tunnel'],
  ['unconfirmed_writes', 'unconfirmed'],
  ['sessions', 'sessions'],
  ['without_usage', 'missing'],
  ['partial_sessions', 'partialCount'],
] as const
const isNumeric = (column: string) => column === 'writes' || column === 'tunnel'
const stamp = useMoment()
type ActivityRow = McpActivity['rows'][number]
const keyOf = (row: ActivityRow) => JSON.stringify([row.session_id, row.work_item_id])
/** A conversation this store keeps no record of: the start of its id tells it from another. */
const strangeSession = (id: string) => `${t('session.plain')} · ${id.slice(0, 8)}`
const missingTask = (row: ActivityRow) =>
  t(row.work_item_id ? 'mcpActivity.gone' : 'mcpActivity.noItem')
function measurement(row: ActivityRow) {
  if (!row.pairs) return t('mcpActivity.unknown')
  if (row.partial_sessions) return `${n(row.measured_pairs)} / ${n(row.pairs)}`
  return t(row.measured_pairs ? 'mcpActivity.usage' : 'mcpActivity.noUsage')
}
const pairCount = computed(() => {
  const totals = data.value?.total
  return totals?.pairs ? `${n(totals.measured_pairs)} / ${n(totals.pairs)}` : '—'
})
const reportFigures = computed(() => {
  const report = data.value
  if (!report) return []
  return [
    ...measures.map(([key, label]) => ({
      key,
      name: t(`mcpActivity.${label}`),
      text: n(report.total[key]),
    })),
    { key: 'changed', name: t('mcpActivity.changed'), text: n(report.changed_items) },
    { key: 'pairs', name: t('mcpActivity.pairs'), text: pairCount.value },
  ]
})
const readCount = computed(() => {
  const count = data.value?.tunnel_reads
  return count ? t('mcpActivity.reads', { count: n(count) }) : t('mcpActivity.noReads')
})
defineExpose({ choices: computed(() => data.value?.choices) })
</script>
<template>
  <PanelLevel
    level="section"
    :title="t('mcpActivity.heading')"
    :about="[t('mcpActivity.intro'), t('mcpActivity.tunnelNote'), t('mcpActivity.periodNote')]"
  >
    <template #beside><SectionScope /></template>
    <p
      v-if="!readable"
      role="status"
    >
      {{ t('mcpActivity.remote') }}
    </p>
    <p
      v-else-if="noPeriod"
      role="status"
    >
      {{ t('analytics.period.incomplete') }}
    </p>
    <div
      v-else-if="unsupported.length"
      class="mcp-filter-note"
    >
      <p
        class="mcp-explanation"
        role="status"
      >
        {{ t('mcpActivity.unsupported', { names }) }}
      </p>
      <VButton
        size="compact"
        variant="text"
        @click="emit('clear-unsupported')"
        >{{ t('mcpActivity.clear') }}</VButton
      >
    </div>
    <PlatformStatePanel
      v-else
      outline="report"
      :state="state"
      @retry="reload++"
    >
      <template #default>
        <div
          v-if="globalSelection && data && data.tunnel_reads !== null"
          class="mcp-read-count"
        >
          <p class="mcp-read-total">
            {{ readCount }}
          </p>
          <p v-if="data.tunnel_missed">
            {{ t('mcpActivity.gaps', { count: n(data.tunnel_missed) }) }}
          </p>
          <p v-else-if="data.tunnel_missed === null">{{ t('mcpActivity.gapsUnknown') }}</p>
          <p class="mcp-explanation">{{ t('mcpActivity.readNote') }}</p>
        </div>
        <DataEmptyState
          v-if="data?.total.writes === 0"
          :title="t('mcpActivity.empty')"
          :description="t('mcpActivity.emptyDetail')"
          compact
        />
        <div
          v-else-if="data"
          class="mcp-report"
        >
          <AnalyticsMetricGroup
            :figures="reportFigures"
            surface
          />
          <p
            v-if="data.total.first_at && data.total.last_at"
            class="mcp-explanation"
          >
            {{
              t('mcpActivity.bounds', {
                first: stamp(data.total.first_at),
                last: stamp(data.total.last_at),
              })
            }}
          </p>
          <PanelLevel
            level="group"
            :title="t('mcpActivity.tools')"
          >
            <ChartTable
              :empty="!data.tools.length"
              :label="t('mcpActivity.tools')"
              :words="{ empty: t('mcpActivity.empty') }"
            >
              <thead>
                <tr>
                  <th
                    scope="col"
                    class="chart-cell chart-heading"
                  >
                    {{ t('mcpActivity.tool') }}
                  </th>
                  <th
                    scope="col"
                    class="chart-cell chart-heading"
                    data-numeric="true"
                  >
                    {{ t('mcpActivity.writes') }}
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="tool in data.tools"
                  :key="tool.tool"
                >
                  <th
                    scope="row"
                    class="chart-cell chart-name mcp-tool"
                  >
                    {{ tool.tool }}
                  </th>
                  <td
                    class="chart-cell"
                    data-numeric="true"
                  >
                    <span class="mcp-tool-count">
                      <span
                        class="mcp-tool-scale"
                        aria-hidden="true"
                      >
                        <span
                          class="mcp-tool-bar"
                          data-part="tool-writes"
                          :style="{ inlineSize: toolWidth(tool.writes) }"
                        />
                      </span>
                      {{ n(tool.writes) }}
                    </span>
                  </td>
                </tr>
              </tbody>
            </ChartTable>
          </PanelLevel>
          <PanelLevel
            level="group"
            :title="t('mcpActivity.activity')"
          >
            <ChartTable
              :empty="!data.rows.length"
              :label="t('mcpActivity.activity')"
              :words="{ empty: t('mcpActivity.empty') }"
            >
              <thead class="mcp-pairs-head">
                <tr>
                  <th
                    v-for="col in [
                      'session',
                      'item',
                      'client',
                      'writes',
                      'tunnel',
                      'coverage',
                      'last',
                    ]"
                    :key="col"
                    scope="col"
                    class="chart-cell chart-heading"
                    :data-numeric="isNumeric(col)"
                  >
                    {{ t(`mcpActivity.${col}`) }}
                  </th>
                </tr>
              </thead>
              <!-- The compact layout changes the row group's and rows' display. Explicit roles preserve their table semantics and the cells' associations. -->
              <!-- eslint-disable vuejs-accessibility/no-redundant-roles -->
              <tbody
                class="mcp-pairs-body"
                role="rowgroup"
              >
                <tr
                  v-for="row in data.rows"
                  :key="keyOf(row)"
                  class="mcp-pair"
                  role="row"
                >
                  <th
                    scope="row"
                    class="chart-cell chart-name mcp-pair-cell"
                    data-activity-field="session"
                    role="rowheader"
                    :data-label="t('mcpActivity.session')"
                  >
                    <SessionLink
                      v-if="row.session_id"
                      :session="row.session_id"
                      :fallback="strangeSession(row.session_id)"
                    /><template v-else>{{ t('mcpActivity.noSession') }}</template>
                  </th>
                  <td
                    class="chart-cell mcp-pair-cell"
                    data-activity-field="item"
                    role="cell"
                    :data-label="t('mcpActivity.item')"
                  >
                    <RichInlines
                      v-if="row.work_item_id && row.reference"
                      :nodes="[
                        {
                          kind: 'reference',
                          reference: { kind: 'work-item', value: row.reference },
                          code: false,
                        },
                      ]"
                    /><template v-else>{{ missingTask(row) }}</template>
                  </td>
                  <td
                    class="chart-cell mcp-pair-cell"
                    data-activity-field="client"
                    role="cell"
                    :data-label="t('mcpActivity.client')"
                  >
                    {{ row.client || t('mcpActivity.unknown') }}
                  </td>
                  <td
                    class="chart-cell mcp-pair-cell"
                    data-activity-field="writes"
                    role="cell"
                    data-numeric="true"
                    :data-label="t('mcpActivity.writes')"
                  >
                    {{ n(row.writes) }}
                  </td>
                  <td
                    class="chart-cell mcp-pair-cell"
                    data-activity-field="tunnel"
                    role="cell"
                    data-numeric="true"
                    :data-label="t('mcpActivity.tunnel')"
                  >
                    {{ n(row.tunnel_writes) }}
                  </td>
                  <td
                    class="chart-cell mcp-pair-cell"
                    data-activity-field="coverage"
                    role="cell"
                    :data-label="t('mcpActivity.coverage')"
                  >
                    {{ measurement(row) }}
                  </td>
                  <td
                    class="chart-cell mcp-pair-cell mcp-pair-last"
                    data-activity-field="last"
                    role="cell"
                    :data-label="t('mcpActivity.last')"
                  >
                    <time
                      v-if="row.last_at"
                      :datetime="row.last_at"
                      >{{ stamp(row.last_at) }}</time><template v-else>{{
                      t('mcpActivity.unknown')
                    }}</template>
                  </td>
                </tr>
              </tbody>
              <!-- eslint-enable vuejs-accessibility/no-redundant-roles -->
            </ChartTable>
            <p
              v-if="data.truncated"
              class="mcp-explanation"
            >
              {{ t('mcpActivity.cut') }}
            </p>
          </PanelLevel>
        </div>
      </template>
    </PlatformStatePanel>
  </PanelLevel>
</template>
<style scoped src="@/shared/ui/chartTable.css"></style>

<style scoped>
.mcp-read-count,
.mcp-report,
.mcp-filter-note {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-4);
  min-width: 0;
}

.mcp-report {
  container-type: inline-size;
}

/* The same table reads in two columns per pair when the full columns would separate its links. */
@container (width < 44rem) {
  .mcp-pairs-head {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    white-space: nowrap;
    overflow: hidden;
    clip-path: inset(50%);
  }

  .mcp-pairs-body {
    display: block;
  }

  .mcp-pair {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--space-2) var(--space-3);
    padding-block: var(--space-3);

    & > .mcp-pair-cell {
      position: static;
      min-inline-size: 0;
      padding: 0;
      text-align: start;
      overflow-wrap: anywhere;
      white-space: normal;

      &::before {
        content: attr(data-label) / '';
        display: block;
        color: var(--color-text-muted);
        font: var(--font-detail);
      }
    }
  }

  .mcp-pair-last {
    grid-area: 2 / 2;
  }
}

.mcp-filter-note {
  justify-items: start;
}

.mcp-explanation {
  max-width: 84ch;
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}

.mcp-read-total {
  margin: 0;
  color: var(--color-text);
  font: var(--font-name);
}

.mcp-tool {
  overflow-wrap: anywhere;
}

.mcp-tool-count {
  display: grid;
  grid-template-columns: max-content minmax(4ch, 1fr);
  gap: var(--space-2);
  align-items: center;
}

.mcp-tool-scale {
  display: block;
  inline-size: clamp(4rem, 18vw, 14rem);
  background: var(--color-surface-muted);
  border-radius: var(--radius-control);
}

.mcp-tool-bar {
  display: block;
  block-size: var(--space-2);
  background: var(--color-series-1);
  border-radius: var(--radius-control);
}
</style>
