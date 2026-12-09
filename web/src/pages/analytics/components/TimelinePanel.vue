<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useElementSize } from '@vueuse/core'

import PanelLevel from '@/pages/analytics/components/PanelLevel.vue'
import SectionScope from '@/pages/analytics/components/SectionScope.vue'
import { periodBounds } from '@/pages/analytics/utils/analyticsPeriod.ts'

import { addressFits, TIMELINE_SCOPES, timelineSelection } from '@/shared/api/analyticsAddress.ts'
import type {
  AnalyticsView,
  TimelineScope,
  TimelineSelection,
} from '@/shared/api/analyticsAddress.ts'
import { fetchTimeline } from '@/shared/api/analyticsTimelineApi.ts'
import type { TimelineRead } from '@/shared/api/analyticsTimelineApi.ts'
import { useReferenceLinks } from '@/shared/lib/referenceLinks.ts'
import ChoiceSelect from '@/shared/ui/ChoiceSelect.vue'
import DataEmptyState from '@/shared/ui/DataEmptyState.vue'
import type { StripRow, TimelineTrack } from '@/shared/ui/timelineGeometry.ts'
import TimelineTracks from '@/shared/ui/TimelineTracks.vue'
import VButton from '@/shared/ui/VButton.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'

const props = defineProps<{
  refreshes: number
  view: AnalyticsView
  space?: string | null
}>()
const emit = defineEmits<{ selection: [selection: TimelineSelection] }>()
const { t } = useI18n()
const resolveReference = useReferenceLinks()
const heading = computed(() => t('analytics.timeline.section'))
const draftScope = ref<TimelineScope>('session')
const draftReferences = ref('')
const refused = ref(false)
const inputLabel = computed(() =>
  t(
    draftScope.value === 'session'
      ? 'analytics.timeline.sessionId'
      : 'analytics.timeline.references',
  ),
)
const inputError = computed(() =>
  refused.value ? t('analytics.timeline.invalidScope') : undefined,
)
const options = computed(() =>
  TIMELINE_SCOPES.map((value) => ({ value, label: t(`analytics.timeline.scopes.${value}`) })),
)
watch(
  () => props.view.timeline,
  (selection) => {
    if (!selection) return
    draftScope.value = selection.scope
    draftReferences.value = selection.references.join(', ')
  },
  { immediate: true },
)
function show() {
  const values =
    draftScope.value === 'items' ? draftReferences.value.split(/[,\s]+/u) : [draftReferences.value]
  const selection = timelineSelection(draftScope.value, values)
  refused.value = selection === null || !addressFits({ ...props.view, timeline: selection })
  if (selection && !refused.value) emit('selection', selection)
}

function chooseScope(value: string) {
  const found = TIMELINE_SCOPES.find((name) => name === value)
  if (found) draftScope.value = found
  refused.value = false
}

const frame = ref<HTMLElement | null>(null)
const { width } = useElementSize(frame)
const resolution = computed(() => Math.min(4096, Math.ceil(width.value / 128) * 128))
const reading = ref(false)
const failed = ref(false)
const noPeriod = ref(false)
const reload = ref(0)
const data = shallowRef<TimelineRead | null>(null)
const now = ref(Date.now())
const identity = computed(() =>
  JSON.stringify([
    props.view.timeline,
    props.view.period,
    props.view.from,
    props.view.to,
    props.space,
  ]),
)
watch(
  [identity, resolution, () => props.refreshes, reload],
  async ([key], previous, cleanup) => {
    const selection = props.view.timeline
    if (key !== previous?.[0]) data.value = null
    failed.value = false
    noPeriod.value = false
    reading.value = false
    if (!selection || !resolution.value) return
    now.value = Date.now()
    const bounds = periodBounds(props.view, new Date(now.value))
    if (!bounds) {
      noPeriod.value = true
      return
    }
    const controller = new AbortController()
    cleanup(() => controller.abort())
    reading.value = true
    try {
      const timeline = await fetchTimeline(
        { ...bounds, selection, width: resolution.value, space: props.space },
        controller.signal,
      )
      if (!controller.signal.aborted) data.value = timeline
    } catch {
      if (!controller.signal.aborted) failed.value = true
    } finally {
      if (!controller.signal.aborted) reading.value = false
    }
  },
  { immediate: true },
)
const scope = computed(() =>
  data.value
    ? { start: Date.parse(data.value.from), end: Date.parse(data.value.to) }
    : { start: now.value - 3_600_000, end: now.value },
)
const tracks = computed<TimelineTrack[]>(() => {
  const timeline = data.value
  if (!timeline) return []
  return timeline.tracks.map((track) => ({
    id: track.id,
    name: track.agent_id
      ? t('analytics.timeline.agentTrack', { id: track.agent_id.slice(0, 8) })
      : t('analytics.timeline.sessionTrack', {
          client: track.client,
          id: track.session_id.slice(0, 8),
        }),
    parentId: track.parent_id,
    segments: track.segments.map((one) => ({
      start: one.start,
      end: one.end,
      state: one.state,
      outsideClaim: one.outside_claim,
      provisional: one.provisional,
      card: one.work_item_id ? timeline.items[one.work_item_id] : undefined,
    })),
    calls: track.calls.map((one) => ({
      start: one.start,
      end: one.end,
      id: one.id,
      kind: one.kind,
      tool: one.tool ?? t('analytics.timeline.call.unnamed'),
      commandClass: one.command_class ?? undefined,
      matcher: one.matcher ?? undefined,
      program: one.program,
      held: one.held,
      ran: one.ran,
    })),
  }))
})
const strips = computed<StripRow[]>(() => {
  const timeline = data.value
  if (!timeline) return []
  const grouped = timeline.scope === 'goal' || timeline.scope === 'items'
  return timeline.item_strips.flatMap((item) => {
    const card = timeline.items[item.work_item_id]
    const rows = [
      ['claim', item.holders.map((span) => ({ ...span, label: span.holder }))],
      ['state', item.states.map((span) => ({ ...span, label: span.category }))],
      ['question', item.questions.map((span) => ({ ...span, label: null }))],
      ['idle', item.held_idle.map((span) => ({ ...span, label: span.holder }))],
    ] as const
    const lanes: StripRow[] = rows
      .filter(([, spans]) => spans.length)
      .map(([key, spans]) => {
        const label = t(`analytics.timeline.strip.${key}`)
        return {
          key,
          tree: {
            id: `${item.work_item_id}:${key}`,
            parentId: grouped ? item.work_item_id : null,
          },
          label,
          spans: spans.map((span, index) => ({
            start: Date.parse(span.start_at),
            end: Date.parse(span.end_at),
            label: span.unknown_reason
              ? t('analytics.timeline.strip.unknown')
              : (span.label ?? label),
            key: `${item.work_item_id}:${key}:${index}`,
            category: 'category' in span ? (span.category ?? undefined) : undefined,
          })),
        }
      })
    return grouped
      ? [
          {
            key: 'group',
            label: card ? `${card.reference} · ${card.title}` : item.work_item_id,
            tree: { id: item.work_item_id, parentId: item.parent_id },
            spans: [],
          },
          ...lanes,
        ]
      : lanes
  })
})
const waiting = computed(() => data.value?.coverage.unavailable.waiting ?? 0)
const unavailable = computed(() => {
  const coverage = data.value?.coverage
  return coverage ? Math.max(0, coverage.total - coverage.current - waiting.value) : 0
})
const counted = computed(() =>
  waiting.value && data.value
    ? data.value.coverage.current / (data.value.coverage.current + waiting.value)
    : null,
)
const extra = computed(() => data.value?.more_tracks.count ?? 0)
const open = (reference: string) =>
  resolveReference({ kind: 'work-item', value: reference })?.open()
</script>

<template>
  <PanelLevel
    level="section"
    :title="heading"
  >
    <template #beside>
      <SectionScope />
    </template>
    <div
      ref="frame"
      class="timeline-panel"
    >
      <form
        class="timeline-selection"
        @submit.prevent="show"
      >
        <ChoiceSelect
          :model-value="draftScope"
          :label="t('analytics.timeline.scopeLabel')"
          :options="options"
          @update:model-value="chooseScope"
        />
        <VTextInput
          v-model="draftReferences"
          :label="inputLabel"
          :error="inputError"
          @update:model-value="refused = false"
        />
        <VButton type="submit">{{ t('analytics.timeline.apply') }}</VButton>
      </form>
      <DataEmptyState
        v-if="!view.timeline"
        :title="t('analytics.timeline.choose')"
        compact
      />
      <DataEmptyState
        v-else-if="noPeriod"
        :title="t('analytics.timeline.noPeriod')"
        compact
      />
      <div
        v-if="failed"
        role="status"
      >
        <span>{{ t('analytics.timeline.readFailed') }}</span>
        <VButton
          variant="text"
          size="compact"
          @click="reload++"
          >{{ t('analytics.timeline.retry') }}</VButton
        >
      </div>
      <TimelineTracks
        v-if="data || reading"
        :label="t('analytics.timeline.label')"
        :scope="scope"
        :now="now"
        :tracks="tracks"
        :strip="strips"
        :idle="data?.idle_folds"
        :counted="counted"
        :loading="reading && !data"
        @open="open"
      />
      <p
        v-if="unavailable"
        class="timeline-coverage"
      >
        {{ t('analytics.timeline.unavailable', { count: unavailable }, unavailable) }}
      </p>
      <p
        v-if="extra"
        class="timeline-coverage"
      >
        {{ t('analytics.timeline.extraTracks', { count: extra }, extra) }}
      </p>
    </div>
  </PanelLevel>
</template>

<style scoped>
.timeline-panel {
  display: grid;
  gap: var(--space-3);
  min-inline-size: 0;
}

.timeline-selection {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: end;
}

.timeline-coverage {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}
</style>
