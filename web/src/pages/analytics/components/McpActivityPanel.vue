<script setup lang="ts">
/** Facts from recorded MCP writes. Each row is one session/item pair, not a usage segment. */
import { computed, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import PanelLevel from '@/pages/analytics/components/PanelLevel.vue'
import SectionScope from '@/pages/analytics/components/SectionScope.vue'
import { useSpendingWords } from '@/pages/analytics/composables/useSpendingWords.ts'
import { periodBounds } from '@/pages/analytics/utils/analyticsPeriod.ts'

import type { AnalyticsView } from '@/shared/api/analyticsAddress.ts'
import type { UsageDimension } from '@/shared/api/analyticsApi.ts'
import { fetchMcpActivity, unsupportedMcpFilters } from '@/shared/api/analyticsMcpApi.ts'
import type { McpActivity } from '@/shared/api/analyticsMcpApi.ts'
import { uiDegraded, uiError, uiLoading, uiReady } from '@/shared/api/platformUiState.ts'
import ChartTable from '@/shared/ui/ChartTable.vue'
import DataEmptyState from '@/shared/ui/DataEmptyState.vue'
import PlatformStatePanel from '@/shared/ui/PlatformStatePanel.vue'
import RichInlines from '@/shared/ui/RichInlines.vue'
import SessionStart from '@/shared/ui/SessionStart.vue'
import VButton from '@/shared/ui/VButton.vue'

const props = defineProps<{
  readable: boolean
  refreshes: number
  view: AnalyticsView
  projectId?: string | null
  space?: string | null
}>()
const emit = defineEmits<{ 'clear-unsupported': [] }>()
const { t, n, d } = useI18n()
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
const stamp = (at: string) => d(new Date(at), 'activity')
type ActivityRow = McpActivity['rows'][number]
const keyOf = (row: ActivityRow) => JSON.stringify([row.session_id, row.work_item_id])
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
          <dl class="mcp-measures">
            <div
              v-for="[key, label] in measures"
              :key="key"
              class="mcp-measure"
            >
              <dt>{{ t(`mcpActivity.${label}`) }}</dt>
              <dd class="mcp-figure">{{ n(data.total[key]) }}</dd>
            </div>
            <div class="mcp-measure">
              <dt>{{ t('mcpActivity.changed') }}</dt>
              <dd class="mcp-figure">{{ n(data.changed_items) }}</dd>
            </div>
            <div class="mcp-measure">
              <dt>{{ t('mcpActivity.pairs') }}</dt>
              <dd class="mcp-figure">
                {{ pairCount }}
              </dd>
            </div>
          </dl>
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
              <thead>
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
              <tbody>
                <tr
                  v-for="row in data.rows"
                  :key="keyOf(row)"
                >
                  <th
                    scope="row"
                    class="chart-cell chart-name"
                  >
                    <SessionStart
                      v-if="row.session_id"
                      :session="row.session_id"
                    /><template v-else>{{ t('mcpActivity.noSession') }}</template>
                  </th>
                  <td class="chart-cell">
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
                  <td class="chart-cell">{{ row.client || t('mcpActivity.unknown') }}</td>
                  <td
                    class="chart-cell"
                    data-numeric="true"
                  >
                    {{ n(row.writes) }}
                  </td>
                  <td
                    class="chart-cell"
                    data-numeric="true"
                  >
                    {{ n(row.tunnel_writes) }}
                  </td>
                  <td class="chart-cell">
                    {{ measurement(row) }}
                  </td>
                  <td class="chart-cell">
                    <time
                      v-if="row.last_at"
                      :datetime="row.last_at"
                      >{{ stamp(row.last_at) }}</time><template v-else>{{
                      t('mcpActivity.unknown')
                    }}</template>
                  </td>
                </tr>
              </tbody>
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

.mcp-filter-note {
  justify-items: start;
}

.mcp-explanation {
  max-width: 84ch;
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-note);
  overflow-wrap: anywhere;
}

.mcp-measures {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 13rem), 1fr));
  gap: var(--space-2);
  margin: 0;
}

.mcp-measure {
  display: grid;
  gap: var(--space-2);
  align-content: space-between;
  min-width: 0;
  padding: var(--space-3);
  color: var(--color-text-muted);
  font: var(--font-detail);
  background: var(--color-surface);
  border-radius: var(--radius-card);
}

.mcp-figure {
  margin: 0;
  color: var(--color-text);
  font: var(--font-row-title);
  font-variant-numeric: tabular-nums;
}

.mcp-read-total {
  margin: 0;
  color: var(--color-text);
  font: var(--font-row-title);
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
