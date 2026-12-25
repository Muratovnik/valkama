<script setup lang="ts">
/**
 * The installation report, presented for an operator instead of dumped as CLI output.
 *
 * The server owns every check and its stable presentation code. This component
 * keeps the causal level order, puts actionable findings first, and leaves raw
 * paths and backend prose behind an explicit technical-details disclosure.
 *
 * The verdict stands over the sheet, and the sheet is the one every Settings tab is: groups of
 * rows, a check's subject where a setting's name stands and its answer where the control does. In
 * two columns of «subject — answer» lines under headings of three sizes, on no ground, the page
 * had no edge to read down and looked like no other tab.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useDocumentVisibility } from '@vueuse/core'

import DoctorFinding from '@/pages/settings/components/DoctorFinding.vue'
import SettingsGroup from '@/pages/settings/components/SettingsGroup.vue'
import SettingsRow from '@/pages/settings/components/SettingsRow.vue'
import SettingsSheet from '@/pages/settings/components/SettingsSheet.vue'
import { useDoctorWords } from '@/pages/settings/composables/useDoctorWords.ts'
import type { DoctorField } from '@/pages/settings/utils/doctorField.ts'

import { fetchDoctorReport } from '@/shared/api/doctorApi.ts'
import type {
  DoctorCheck,
  DoctorLevel,
  DoctorReport,
  DoctorStatus,
} from '@/shared/api/doctorApi.ts'
import { uiDegraded, uiError, uiLoading, uiReady } from '@/shared/api/platformUiState.ts'
import type { PlatformUiState } from '@/shared/api/platformUiState.ts'
import { focusOnNothing } from '@/shared/lib/focusRight.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import { useFocusThroughWait } from '@/shared/lib/useFocusThroughWait.ts'
import { useMoment } from '@/shared/lib/useMoment.ts'
import { useDiagnosticsStore } from '@/shared/stores/diagnosticsStore.ts'
import { useLoadingPresence } from '@/shared/ui/loadingPresence.ts'
import { useOverlaySuspension } from '@/shared/ui/overlayScope.ts'
import PlatformStatePanel from '@/shared/ui/PlatformStatePanel.vue'
import SectionHeading from '@/shared/ui/SectionHeading.vue'
import SemanticState from '@/shared/ui/SemanticState.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  previous?: DoctorReport | null
  returning?: boolean
  beforeCheck?: () => Promise<void>
}>()
const emit = defineEmits<{
  'checked': [report: DoctorReport]
  'open-field': [field: DoctorField]
}>()
const { t, te } = useI18n()
const moment = useMoment()
const words = useDoctorWords()
const report = ref<DoctorReport | null>(props.previous ?? null)
let present = true
onBeforeUnmount(() => {
  present = false
})
const loading = ref(false)
const failed = ref(false)
const cold = useLoadingPresence(() => !report.value && !failed.value)
/** A report counts as looked at while it is drawn: not under another tab, nor in a hidden window. */
const diagnostics = useDiagnosticsStore()
const suspended = useOverlaySuspension(() => false)
const visibility = useDocumentVisibility()
watch(
  () =>
    !cold.held.value && !suspended.value && visibility.value === 'visible' ? report.value : null,
  (shown) => {
    if (shown) diagnostics.look(shown)
  },
  { immediate: true },
)
/** Check again waits disabled as the report is read, and takes focus back once it is. */
const root = ref<HTMLElement | null>(null)
useFocusThroughWait(
  () => root.value,
  () => loading.value,
)
const ORDER: Record<DoctorStatus, number> = { fail: 0, warn: 1, unknown: 2, off: 3, ok: 4 }
const PANEL_PAYLOAD = true as const

const levels = computed<readonly DoctorLevel[]>(() =>
  (report.value?.levels ?? []).map((level) => ({
    ...level,
    checks: [...level.checks].sort((left, right) => ORDER[left.status] - ORDER[right.status]),
  })),
)
const findings = computed(() => levels.value.flatMap((level) => level.checks))
const attention = computed(() =>
  findings.value.filter(({ status }) => ['fail', 'unknown', 'warn'].includes(status)),
)
const optional = computed(() => findings.value.filter(({ status }) => status === 'off'))
const passedLevels = computed(() =>
  levels.value
    .map((level) => ({ ...level, checks: level.checks.filter((check) => check.status === 'ok') }))
    .filter((level) => level.checks.length),
)
const recheckLabel = computed(() => (loading.value ? t('health.checking') : t('health.recheck')))
const resourceState = computed<PlatformUiState<true>>(() => {
  if (!report.value) return failed.value ? uiError('health.loadFailed') : uiLoading()
  const parsed = new Date(report.value.checked_at)
  const observedAt = Number.isNaN(parsed.valueOf())
    ? new Date(0).toISOString()
    : parsed.toISOString()
  if (failed.value) return uiDegraded(PANEL_PAYLOAD, observedAt, 'health.refreshFailed')
  return loading.value ? uiDegraded(PANEL_PAYLOAD, observedAt) : uiReady(PANEL_PAYLOAD)
})
const checkedAt = computed(() => moment(report.value?.checked_at))

/** Passed checks whose detail is news rather than the answer over again: a row says it as well. */
const NAMED_WHEN_PASSED = new Set([
  'hook-last-event',
  'planning-write-other-clients',
  'quota-poll-rate-limited',
])
/** What a passed row says under its subject: its news, or the detail where it has no answer. */
const passedNews = (check: DoctorCheck) =>
  NAMED_WHEN_PASSED.has(check.presentation.code) || !words(check, 'answer')
    ? words(check, 'detail')
    : ''

function tone(status: DoctorStatus): string {
  return {
    fail: 'unavailable',
    warn: 'degraded',
    ok: 'ready',
    unknown: 'degraded',
    off: 'not-observed',
  }[status]
}

function levelLabel(level: DoctorLevel): string {
  const key = `health.level.${level.id}`
  return te(key) ? t(key) : level.title
}

async function load() {
  if (loading.value) return
  loading.value = true
  failed.value = false
  try {
    await props.beforeCheck?.()
    if (!present) return
    const accepted = await fetchDoctorReport()
    diagnostics.record(accepted)
    if (present) {
      report.value = accepted
      emit('checked', accepted)
    }
  } catch (error) {
    console.error(error)
    failed.value = true
  } finally {
    loading.value = false
  }
}

onMounted(async () => {
  const priorFocus = document.activeElement
  await load()
  await nextTick()
  if (!props.returning || !present) return
  if (!focusOnNothing() && document.activeElement !== priorFocus) return
  const field = root.value?.querySelector<HTMLButtonElement>('.doctor-open-field')
  placeFocus(field ?? root.value?.querySelector<HTMLButtonElement>('.health-head button'))
})
const busyMark = computed(() => loading.value || undefined)
const healthLabel = computed(() => {
  if (loading.value) return t('doctorView.refreshing')
  return report.value ? t(`health.overall.${report.value.status}`) : ''
})
</script>

<template>
  <section
    ref="root"
    class="installation-health"
    :aria-label="t('health.heading')"
    :aria-busy="busyMark"
  >
    <header
      v-if="!cold.held.value && report"
      class="health-head health-summary"
    >
      <div class="health-result">
        <SemanticState
          dimension="integration-health"
          variant="dot"
          label=""
          aria-hidden="true"
          :state="tone(report.status)"
        />
        <SectionHeading as="h2">{{ healthLabel }}</SectionHeading>
      </div>
      <div class="health-refresh">
        <span class="health-checked">{{ t('health.lastChecked', { at: checkedAt }) }}</span>
        <VButton
          v-tooltip.name="recheckLabel"
          variant="ghost"
          :aria-label="recheckLabel"
          :disabled="loading"
          icon
          @click="load"
          ><VIcon name="refresh"
        /></VButton>
      </div>
    </header>
    <PlatformStatePanel
      outline="settings"
      :state="resourceState"
      @retry="load"
    >
      <template #default>
        <SettingsSheet>
          <SettingsGroup
            v-if="attention.length"
            as="h3"
            class="health-attention"
            :title="t('health.attention')"
          >
            <DoctorFinding
              v-for="check in attention"
              :key="check.id"
              :check="check"
              @open-field="emit('open-field', $event)"
            />
          </SettingsGroup>
          <SettingsGroup
            v-if="optional.length"
            as="h3"
            class="health-optional"
            :title="t('doctorView.off')"
          >
            <DoctorFinding
              v-for="check in optional"
              :key="check.id"
              :check="check"
              @open-field="emit('open-field', $event)"
            />
          </SettingsGroup>
          <SettingsGroup
            v-for="level in passedLevels"
            :key="level.id"
            as="h3"
            class="health-passed"
            :title="levelLabel(level)"
          >
            <SettingsRow
              v-for="check in level.checks"
              :key="check.id"
              class="health-passed-row"
              :label="words(check, 'title')"
              :hint="passedNews(check)"
            >
              <SemanticState
                dimension="integration-health"
                state="ready"
                :label="words(check, 'answer') || t('doctorView.passed')"
                quiet
              />
            </SettingsRow>
          </SettingsGroup>
          <SettingsGroup
            v-if="report?.facts.length"
            as="h3"
            class="health-facts"
            :title="t('doctorView.facts')"
          >
            <SettingsRow
              v-for="fact in report.facts"
              :key="fact.id"
              :label="words(fact, 'title')"
              stack
            >
              <p class="health-fact">{{ words(fact, 'detail') }}</p>
            </SettingsRow>
          </SettingsGroup>
        </SettingsSheet>
      </template>
    </PlatformStatePanel>
  </section>
</template>
<style scoped src="./installation-health.css"></style>
