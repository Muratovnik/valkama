<script setup lang="ts">
/**
 * The installation report, presented for an operator instead of dumped as CLI output.
 *
 * The server owns every check and its stable presentation code. This component
 * keeps the causal level order, puts actionable findings first, and leaves raw
 * paths and backend prose behind an explicit technical-details disclosure.
 *
 * Its headings rank by what holds them, from the `h2` right under the module's name: what needs
 * attention and the passed checks are each an `h3` under it, and a passed level an `h4` under the
 * passed checks. A rank says nesting only: each heading's size is its `rank`'s, as before.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useDocumentVisibility } from '@vueuse/core'

import DoctorCommand from '@/pages/settings/components/DoctorCommand.vue'
import DoctorTechnical from '@/pages/settings/components/DoctorTechnical.vue'
import { DOCTOR_FIELDS, doctorField } from '@/pages/settings/utils/doctorField.ts'
import type { DoctorField } from '@/pages/settings/utils/doctorField.ts'
import { findingParameters, formatMoment } from '@/pages/settings/utils/doctorParameters.ts'

import { fetchDoctorReport } from '@/shared/api/doctorApi.ts'
import type {
  DoctorCheck,
  DoctorFact,
  DoctorLevel,
  DoctorReport,
  DoctorStatus,
} from '@/shared/api/doctorApi.ts'
import { uiDegraded, uiError, uiLoading, uiReady } from '@/shared/api/platformUiState.ts'
import type { PlatformUiState } from '@/shared/api/platformUiState.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import { useFocusThroughWait } from '@/shared/lib/useFocusThroughWait.ts'
import { useDiagnosticsStore } from '@/shared/stores/diagnosticsStore.ts'
import CountBadge from '@/shared/ui/CountBadge.vue'
import { useLoadingPresence } from '@/shared/ui/loadingPresence.ts'
import { useOverlaySuspension } from '@/shared/ui/overlayScope.ts'
import PlatformStatePanel from '@/shared/ui/PlatformStatePanel.vue'
import SectionHeading from '@/shared/ui/SectionHeading.vue'
import SemanticState from '@/shared/ui/SemanticState.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VDisclosure from '@/shared/ui/VDisclosure.vue'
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
const { d, locale, t, te } = useI18n()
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
const findings = computed(() =>
  levels.value.flatMap((level) => level.checks.map((check) => ({ level, check }))),
)
const attention = computed(() =>
  findings.value.filter(({ check }) => ['fail', 'unknown', 'warn'].includes(check.status)),
)
const optional = computed(() => findings.value.filter(({ check }) => check.status === 'off'))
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
const checkedAt = computed(() =>
  report.value ? formatMoment(report.value.checked_at, { d, locale: locale.value }) : '',
)

/** Passed checks whose detail names somebody, so a passed row says it beside the title. */
function namedWhenPassed(check: DoctorCheck): boolean {
  return ['hook-last-event', 'planning-write-other-clients'].includes(check.presentation.code)
}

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

function finding(check: DoctorCheck | DoctorFact, part: 'title' | 'detail' | 'fix'): string {
  const { code, parameters } = check.presentation
  if (code === 'planning-write-identity' && part === 'detail') {
    const { writes, days } = parameters
    if (Array.isArray(writes) && writes.length === 0) return t('doctorView.noWrites', { days })
  }
  if (code === 'transcript-archive-attention' && part === 'fix') {
    // The server groups three independent conditions under one warning.
    return ['lost', 'orphans', 'pending']
      .filter((name) => {
        const count = parameters[name]
        return typeof count === 'number' && count > 0
      })
      .map((name) => t(`health.finding.${code}.advice.${name}`))
      .join(' ')
  }
  const key = `health.finding.${code}.${part}`
  if (te(key)) return t(key, findingParameters(check, { d, locale: locale.value, t, te }))
  if (part === 'fix' && (!('fix' in check) || !check.fix)) return ''
  return t(`health.findingFallback.${part}`)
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
  if (document.activeElement !== document.body && document.activeElement !== priorFocus) return
  const field = root.value?.querySelector<HTMLButtonElement>('.doctor-open-field')
  placeFocus(field ?? root.value?.querySelector<HTMLButtonElement>('.health-head button'))
})
const busyMark = computed(() => loading.value || undefined)
const healthLabel = computed(() => {
  if (loading.value) return t('doctorView.refreshing')
  return report.value ? t(`health.overall.${report.value.status}`) : ''
})
/** What the press that opens the setting a finding is mended in says; nothing without one. */
function remedyOf(check: DoctorCheck) {
  const field = doctorField(check.presentation.code)
  return field && t(`settings.diagnostics.${DOCTOR_FIELDS[field].press}`)
}
function openRemedy(check: DoctorCheck) {
  const field = doctorField(check.presentation.code)
  if (field) emit('open-field', field)
}
const checkLabel = (check: DoctorCheck) =>
  check.status === 'unknown' ? t('doctorView.unknown') : t(`health.overall.${check.status}`)
const optionalNames = computed(() =>
  optional.value.map(({ check }) => finding(check, 'title')).join(' · '),
)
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
      <div class="health-head-copy">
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
        <div class="health-summary-counts">
          <span class="health-countline"
            >{{ t('settings.diagnostics.needsAttention') }}
            <CountBadge
              placement="inline"
              :value="attention.length"
          /></span>
          <span class="health-countline"
            >{{ t('settings.diagnostics.passed') }}
            <CountBadge
              placement="inline"
              :value="report.summary.ok"
          /></span>
          <span
            v-if="optional.length"
            class="health-countline"
            >{{ t('doctorView.off') }}
            <CountBadge
              placement="inline"
              :value="optional.length"
          /></span>
        </div>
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
      outline="diagnostics"
      :state="resourceState"
      @retry="load"
    >
      <template #default>
        <section
          v-if="attention.length"
          class="health-attention"
        >
          <SectionHeading
            as="h3"
            rank="group"
            >{{ t('health.attention') }}</SectionHeading
          >
          <ul class="health-list">
            <li
              v-for="{ check, level } in attention"
              :key="check.id"
              class="health-finding"
              :data-check="check.id"
            >
              <div class="health-finding-head">
                <div
                  class="health-finding-state"
                  :data-state="tone(check.status)"
                >
                  <SemanticState
                    dimension="integration-health"
                    variant="dot"
                    :state="tone(check.status)"
                    :label="checkLabel(check)"
                  />
                  <strong class="health-finding-title">{{ finding(check, 'title') }}</strong>
                </div>
                <span class="health-group">{{ levelLabel(level) }}</span>
              </div>
              <p
                v-if="check.status === 'unknown'"
                class="health-detail"
              >
                {{ t('doctorView.unknown') }}
              </p>
              <p class="health-detail">{{ finding(check, 'detail') }}</p>
              <div
                v-if="finding(check, 'fix')"
                class="health-action"
              >
                <span>{{ finding(check, 'fix') }}</span>
                <VButton
                  v-if="remedyOf(check)"
                  class="doctor-open-field"
                  size="compact"
                  @click="openRemedy(check)"
                  >{{ remedyOf(check) }}</VButton
                >
              </div>
              <DoctorCommand :check="check" />
              <DoctorTechnical :check="check" />
            </li>
          </ul>
        </section>
        <VDisclosure
          v-if="optional.length"
          class="health-optional"
          heading="h3"
        >
          <template #summary>
            <span>{{ t('doctorView.off') }}</span>
            <span class="health-optional-names">{{ optionalNames }}</span>
          </template>
          <ul class="health-list">
            <li
              v-for="{ check } in optional"
              :key="check.id"
              class="health-finding"
              :data-check="check.id"
            >
              <strong class="health-finding-title">{{ finding(check, 'title') }}</strong>
              <p class="health-detail">{{ finding(check, 'detail') }}</p>
              <p
                v-if="finding(check, 'fix')"
                class="health-detail"
              >
                {{ finding(check, 'fix') }}
              </p>
              <VButton
                v-if="remedyOf(check)"
                class="doctor-open-field"
                size="compact"
                @click="openRemedy(check)"
                >{{ remedyOf(check) }}</VButton
              >
              <DoctorCommand :check="check" />
              <DoctorTechnical :check="check" />
            </li>
          </ul>
        </VDisclosure>
        <section
          v-if="passedLevels.length"
          class="health-passed"
        >
          <SectionHeading
            as="h3"
            rank="group"
            >{{ t('settings.diagnostics.passed') }}</SectionHeading
          >
          <div class="health-passed-grid">
            <section
              v-for="level in passedLevels"
              :key="level.id"
              class="health-passed-level"
            >
              <h4 class="health-passed-title">{{ levelLabel(level) }}</h4>
              <ul class="health-list">
                <li
                  v-for="check in level.checks"
                  :key="check.id"
                  class="health-passed-row"
                >
                  <SemanticState
                    dimension="integration-health"
                    state="ready"
                    variant="dot"
                    :label="t('settings.diagnostics.passed')"
                  />
                  <span
                    >{{ finding(check, 'title')
                    }}<template v-if="namedWhenPassed(check)">
                      · {{ finding(check, 'detail') }}</template
                    ></span
                  >
                </li>
              </ul>
            </section>
          </div>
        </section>
        <VDisclosure
          v-if="report?.facts.length"
          class="health-facts"
          heading="h3"
        >
          <template #summary>{{ t('doctorView.facts') }}</template>
          <dl class="health-facts-list">
            <div
              v-for="fact in report.facts"
              :key="fact.id"
              class="health-fact"
            >
              <dt>{{ finding(fact, 'title') }}</dt>
              <dd class="health-detail">{{ finding(fact, 'detail') }}</dd>
            </div>
          </dl>
        </VDisclosure>
      </template>
    </PlatformStatePanel>
  </section>
</template>
<style scoped src="./installation-health.css"></style>
