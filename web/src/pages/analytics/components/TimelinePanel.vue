<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useElementSize } from '@vueuse/core'

import PanelLevel from '@/pages/analytics/components/PanelLevel.vue'
import SectionScope from '@/pages/analytics/components/SectionScope.vue'
import TimelineScopeSelect from '@/pages/analytics/components/TimelineScopeSelect.vue'
import { useTimelineScope } from '@/pages/analytics/composables/useTimelineScope.ts'
import { periodBounds } from '@/pages/analytics/utils/analyticsPeriod.ts'

import type { AnalyticsView, TimelineSelection } from '@/shared/api/analyticsAddress.ts'
import { fetchTimeline, TimelineSelectionRejected } from '@/shared/api/analyticsTimelineApi.ts'
import type { TimelineRead } from '@/shared/api/analyticsTimelineApi.ts'
import { reportAnalyticsUse } from '@/shared/api/analyticsUses.ts'
import { unnamedAgent } from '@/shared/lib/agentName.ts'
import { useReferenceLinks } from '@/shared/lib/referenceLinks.ts'
import { useSessionNames } from '@/shared/lib/sessionNames.ts'
import { useMoment } from '@/shared/lib/useMoment.ts'
import DataEmptyState from '@/shared/ui/DataEmptyState.vue'
import type { StripRow, TimelineTrack } from '@/shared/ui/timelineGeometry.ts'
import TimelineTracks from '@/shared/ui/TimelineTracks.vue'
import VButton from '@/shared/ui/VButton.vue'

const props = defineProps<{
  refreshes: number
  view: AnalyticsView
  projectId?: string | null
  space?: string | null
  stateBytes?: number
}>()
const emit = defineEmits<{ selection: [selection: TimelineSelection | undefined] }>()
const { locale, n, t, te } = useI18n()
const moment = useMoment()
reportAnalyticsUse('timeline_open')
const resolveReference = useReferenceLinks()
const { awaited, nameOf } = useSessionNames()

/** A session by its conversation's name; one of no record by its client and its id's start. */
const sessionName = ({ client, session_id: id }: { client: string; session_id: string }) =>
  nameOf(id) ||
  (awaited(id)
    ? t('session.plain')
    : t('analytics.timeline.sessionTrack', { client, id: id.slice(0, 8) }))
const heading = computed(() => t('analytics.timeline.section'))
const chooser = useTimelineScope({
  allowAll: false,
  refreshes: () => props.refreshes,
  scope: () => ({ projectId: props.projectId ?? null, space: props.space ?? null }),
  select: (selection) => emit('selection', selection),
  stateBytes: () => props.stateBytes,
  view: () => props.view,
})
const { shown, vacant, waiting: naming } = chooser
const frame = ref<HTMLElement | null>(null)
const { width } = useElementSize(frame)
const resolution = computed(() => Math.min(4096, Math.ceil(width.value / 128) * 128))
const reading = ref(false)
const failure = ref<'scope' | 'request' | 'read' | null>(null)
const rejection = computed(() => {
  if (failure.value === 'scope') return t('analytics.timeline.selectionRejected')
  if (failure.value === 'request') return t('analytics.timeline.requestRejected')
  return null
})
const noPeriod = ref(false)
const reload = ref(0)
const data = shallowRef<TimelineRead | null>(null)
const now = ref(Date.now())
const identity = computed(() =>
  JSON.stringify([
    shown.value,
    props.view.period,
    props.view.from,
    props.view.to,
    props.space,
    props.projectId,
  ]),
)
watch(
  [identity, resolution, () => props.refreshes, reload],
  async ([key], previous, cleanup) => {
    const selection = shown.value
    if (key !== previous?.[0]) data.value = null
    failure.value = null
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
        {
          ...bounds,
          selection,
          width: resolution.value,
          space: props.space,
          projectId: props.projectId,
        },
        controller.signal,
      )
      if (!controller.signal.aborted) data.value = timeline
    } catch (error) {
      if (!controller.signal.aborted)
        failure.value = error instanceof TimelineSelectionRejected ? error.reason : 'read'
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
const chosenMoment = computed(() => {
  const at = Date.parse(props.view.timelineMoment ?? '')
  return data.value && at >= scope.value.start && at < scope.value.end ? at : undefined
})
const focus = computed(() =>
  props.view.timelineMoment && chosenMoment.value === undefined ? null : props.view.timeline?.focus,
)
const tracks = computed<TimelineTrack[]>(() => {
  const timeline = data.value
  if (!timeline) return []
  return timeline.tracks.map((track) => ({
    id: track.id,
    session: track.agent_id ? undefined : track.session_id,
    name: track.agent_id
      ? track.agent_label || unnamedAgent(track.agent_id, t)
      : sessionName(track),
    parentId: track.parent_id,
    selected: Boolean(
      focus.value &&
      track.session_id === shown.value?.references[0] &&
      track.agent_id === focus.value.agentId,
    ),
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
      heldSeconds: one.held,
      heldBackgroundSeconds: one.held_background,
      selected: one.id === focus.value?.callId,
      ranSeconds: one.ran,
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
      ['state', item.states.map((span) => ({ ...span, label: categoryName(span.category) }))],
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
function categoryName(category: string | null) {
  if (category === 'container') return t('analytics.timeline.strip.accepted')
  const key = `workItem.category.${category}`
  return category && te(key) ? t(key) : t('analytics.timeline.strip.unknown')
}
const waiting = computed(() => data.value?.coverage.unavailable.waiting ?? 0)
const waitingWords = computed(() =>
  t('analytics.timeline.waitingRuns', { count: n(waiting.value) }, waiting.value),
)
const awaiting = computed(() =>
  waiting.value > 0 && data.value?.coverage.current === 0 ? waitingWords.value : undefined,
)
const unavailable = computed(() => {
  const coverage = data.value?.coverage
  return coverage ? Math.max(0, coverage.total - coverage.current - waiting.value) : 0
})
const counted = computed(() =>
  waiting.value && data.value && !awaiting.value
    ? data.value.coverage.current / (data.value.coverage.current + waiting.value)
    : null,
)
const selectedCall = computed(() =>
  tracks.value.find((track) => track.selected)?.calls.find((call) => call.selected),
)
const omittedCalls = computed(
  () => data.value?.tracks.reduce((sum, track) => sum + track.calls_outside_resolution, 0) ?? 0,
)
const recordingLimits = computed(() => {
  const limits = data.value?.client_limits.codex ?? []
  const labels = [...new Set(limits)]
    .map((limit) => `analytics.timeline.recordingLimits.${limit}`)
    .filter((key) => te(key))
    .map((key) => t(key))
  return new Intl.ListFormat(locale.value).format(labels)
})
const unreadTime = computed(() => data.value?.unread_agent_seconds ?? 0)
const extra = computed(() => data.value?.more_tracks.count ?? 0)
const coverage = computed(() =>
  [
    unavailable.value
      ? t('analytics.timeline.unavailable', { count: unavailable.value }, unavailable.value)
      : '',
    extra.value ? t('analytics.timeline.extraTracks', { count: extra.value }, extra.value) : '',
  ].filter(Boolean),
)
const about = computed(() => [
  t('analytics.timeline.gestures'),
  t('analytics.timeline.filters'),
  ...coverage.value,
])
/** The tracks hold their place from the first moment: while the names are read, then the time. */
const firstRead = computed(() => !data.value && (reading.value || naming.value))
const open = (reference: string) =>
  resolveReference({ kind: 'work-item', value: reference })?.open()
</script>

<template>
  <PanelLevel
    level="section"
    :title="heading"
    :about="about"
  >
    <template #beside>
      <SectionScope />
      <span
        v-if="coverage.length || omittedCalls || unreadTime"
        class="timeline-coverage"
        >{{ t('analytics.timeline.partial') }}</span
      >
    </template>
    <div
      ref="frame"
      class="timeline-panel"
    >
      <TimelineScopeSelect :scope="chooser" />
      <DataEmptyState
        v-if="vacant"
        :title="vacant"
        compact
      />
      <DataEmptyState
        v-else-if="noPeriod"
        :title="t('analytics.timeline.noPeriod')"
        compact
      />
      <p
        v-if="rejection"
        class="timeline-coverage"
        role="status"
      >
        {{ rejection }}
      </p>
      <div
        v-if="failure === 'read'"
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
        v-if="data || firstRead"
        :key="identity"
        :label="t('analytics.timeline.label')"
        :scope="scope"
        :now="now"
        :tracks="tracks"
        :strip="strips"
        :idle="data?.idle_folds"
        :counted="counted"
        :awaiting="awaiting"
        :loading="firstRead"
        :moment="chosenMoment"
        @open="open"
      />
      <p
        v-if="chosenMoment !== undefined"
        class="timeline-coverage"
        data-part="timeline-moment"
      >
        {{ t('analytics.waits.moment', { time: moment(chosenMoment) }) }}
        <span v-if="selectedCall">
          · {{ t('analytics.timeline.selectedCall', { tool: selectedCall.tool }) }}</span
        >
        <span v-else-if="focus?.callId">
          · {{ t('analytics.timeline.selectedCallUnavailable') }}</span
        >
      </p>
      <p
        v-if="waiting && !awaiting"
        class="timeline-coverage"
      >
        {{ waitingWords }}
      </p>
      <p
        v-if="recordingLimits"
        class="timeline-coverage"
        data-note="recording-limits"
      >
        {{ t('analytics.timeline.recordingLimits.note', { limits: recordingLimits }) }}
      </p>
      <p
        v-if="omittedCalls"
        class="timeline-coverage"
      >
        {{ t('analytics.timeline.omittedCalls', { count: omittedCalls }, omittedCalls) }}
      </p>
      <p
        v-if="unreadTime"
        class="timeline-coverage"
      >
        {{
          t('analytics.timeline.unreadTime', {
            seconds: n(unreadTime, { maximumFractionDigits: 3 }),
          })
        }}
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

.timeline-coverage {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}
</style>
