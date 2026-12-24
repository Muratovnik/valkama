<script setup lang="ts">
/**
 * The owner's Windows alerts: whether, about what, how much they say, and whether
 * Windows will show them. A browser tab shows the same screen as the desktop app,
 * because the process that wrote the event sends the alert, never a page.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import SettingsGroup from '@/pages/settings/components/SettingsGroup.vue'
import SettingsRow from '@/pages/settings/components/SettingsRow.vue'
import { useAlertChannel } from '@/pages/settings/composables/useAlertChannel.ts'
import { useAlertSettings } from '@/pages/settings/composables/useAlertSettings.ts'
import type { AlertReadiness } from '@/pages/settings/utils/alertReadiness.ts'

import { ALERT_CONTENTS, ALERT_EVENTS } from '@/shared/api/alertsApi.ts'
import type { AlertEvent } from '@/shared/api/alertsApi.ts'
import { failureSentence, saidWithin } from '@/shared/lib/failureWords.ts'
import type { FailureWords } from '@/shared/lib/failureWords.ts'
import type { ChoiceOption } from '@/shared/ui/choiceControls.ts'
import FailureAnswer from '@/shared/ui/FailureAnswer.vue'
import FieldError from '@/shared/ui/FieldError.vue'
import PlatformStatePanel from '@/shared/ui/PlatformStatePanel.vue'
import SelectionControl from '@/shared/ui/SelectionControl.vue'
import SemanticState from '@/shared/ui/SemanticState.vue'
import ToggleSwitch from '@/shared/ui/ToggleSwitch.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{ locale: string }>()
const { t } = useI18n()
const { settings, confirmed, panelState, load, update, failureOf, saveLanguage } = useAlertSettings(
  () => props.locale,
)
const { readiness, checking, sending, testOutcome, recheck, sendTest } = useAlertChannel()

const EVENTS_LABEL_ID = 'settings-alerts-events-label'

// The alert service returns effective values only. Keep the comparison in step with
// server/alerts/settings.py, even while the master switch masks the saved choices.
const eventDefaults: Record<AlertEvent, boolean> = {
  question: true,
  review: true,
  launchFailed: false,
  quota: true,
}
/** Windows still speaks the language the app had before: a change that did not hold, not one under way. */
const languageBehind = computed(() => {
  const said = confirmed.value?.locale
  if (said === undefined) return false
  if (failureOf('locale')) return true
  return settings.value?.locale === said && said !== props.locale
})
const enabledDefault = computed(() => (settings.value?.enabled ? undefined : t('alerts.on')))
const contentDefault = computed(() =>
  settings.value?.content === 'title' ? undefined : t('alerts.content.title'),
)

function eventNote(event: AlertEvent) {
  const record = settings.value
  if (!record) return ''
  const value = record.events[event]
  const initial = eventDefaults[event]
  const words = (on: boolean) => t(on ? 'alerts.on' : 'alerts.off')
  const notes = []
  if (!record.enabled) notes.push(t('settings.savedChoice', { value: words(value) }))
  if (value !== initial) notes.push(t('settings.defaultValue', { value: words(initial) }))
  return notes.join(' · ')
}

const contentOptions = computed<ChoiceOption[]>(() =>
  ALERT_CONTENTS.map((value) => ({ value, label: t(`alerts.content.${value}`) })),
)
const contentHint = computed(() =>
  settings.value?.content === 'prompt'
    ? `${t('alerts.contentHint')} ${t('alerts.contentPromptHint')}`
    : t('alerts.contentHint'),
)

const quotaHint = computed(() =>
  t('alerts.example.hint', {
    account: settings.value?.content === 'generic' ? '' : t('alerts.example.named'),
  }),
)
const readinessState = computed(() => readiness.value?.state ?? 'not-observed')
const readinessText = computed(() =>
  readiness.value ? readinessLabel(readiness.value) : t('alerts.checking'),
)
const readinessNote = computed(() => (readiness.value ? readinessDetail(readiness.value) : ''))
const recheckLabel = computed(() => (checking.value ? t('alerts.checking') : t('alerts.recheck')))
const testLabel = computed(() => (sending.value ? t('alerts.testSending') : t('alerts.test')))
const testRefusal = computed(() =>
  testOutcome.value === null || testOutcome.value.code === 'ready'
    ? ''
    : refusedTest(testOutcome.value),
)
/** Waiting keeps focus on the button, so it is `aria-disabled`, and absent rather than false. */
const checkingMark = computed(() => checking.value || undefined)
const sendingMark = computed(() => sending.value || undefined)

/** The master switch clears every box on screen and keeps what was chosen underneath. */
function eventChecked(event: AlertEvent): boolean {
  return settings.value !== null && settings.value.enabled && settings.value.events[event]
}

function eventFailureId(event: AlertEvent): string | undefined {
  return failureOf(event) ? `${EVENTS_LABEL_ID}-${event}` : undefined
}

function selectContent(value: string) {
  const content = ALERT_CONTENTS.find((known) => known === value)
  if (content !== undefined) update({ key: 'content', value: content })
}

function readinessLabel(answer: AlertReadiness): string {
  return t(`alerts.readiness.${answer.code}.label`)
}

/** A check that failed says what it could not learn, the server's answer kept; the rest, the cure. */
function readinessDetail(answer: AlertReadiness): FailureWords {
  if (answer.code === 'ready') return ''
  if (answer.code !== 'failed' && answer.code !== 'unavailable')
    return t(`alerts.readiness.${answer.code}.detail`)
  if (answer.reason !== null) return answer.reason
  return answer.answer
    ? { text: t('alerts.readiness.failed.answered'), answer: answer.answer }
    : t('alerts.readiness.failed.detail')
}

function refusedTest(answer: AlertReadiness): FailureWords {
  return saidWithin(readinessDetail(answer), (reason) => `${readinessLabel(answer)}: ${reason}`)
}
</script>

<template>
  <SettingsGroup :title="t('alerts.title')">
    <!-- In place of the rows, the panel lies inside the group as a thing of its own: flush
         under the head it took the head's tone and ran into it, and its round corners
         stood out of the group's edge. -->
    <div
      v-if="!settings"
      class="settings-alerts-panel"
    >
      <PlatformStatePanel
        outline="fields"
        :state="panelState"
        compact
        @retry="load"
      />
    </div>
    <template v-else>
      <SettingsRow
        v-if="confirmed && languageBehind"
        data-alert-row="language"
        :label="t('alerts.confirmedLanguage', { language: t(`language.${confirmed.locale}`) })"
        :failure="failureOf('locale')"
      >
        <VButton
          class="settings-alerts-retry"
          size="compact"
          @click="saveLanguage"
          >{{ t('alerts.retryLanguage') }}</VButton
        >
      </SettingsRow>
      <SettingsRow
        :label="t('alerts.enabled')"
        :hint="t('alerts.enabledHint')"
        :default-value="enabledDefault"
        :failure="failureOf('enabled')"
      >
        <ToggleSwitch
          v-tooltip.detail="t('alerts.enabledDetail')"
          class="settings-alerts-control settings-alerts-switch"
          :model-value="settings.enabled"
          :label="t('alerts.enabled')"
          :on-label="t('alerts.on')"
          :off-label="t('alerts.off')"
          @update:model-value="update({ key: 'enabled', value: $event })"
        />
      </SettingsRow>

      <SettingsRow
        :label="t('alerts.events')"
        :hint="t('alerts.eventsHint')"
        :label-id="EVENTS_LABEL_ID"
        stack
      >
        <div
          class="settings-alerts-control settings-alerts-events"
          role="group"
          :aria-labelledby="EVENTS_LABEL_ID"
        >
          <template
            v-for="event in ALERT_EVENTS"
            :key="event"
          >
            <label
              class="settings-alerts-event"
              :class="{ muted: !settings.enabled }"
            >
              <input
                class="settings-alerts-box"
                type="checkbox"
                :checked="eventChecked(event)"
                :disabled="!settings.enabled"
                :aria-describedby="eventFailureId(event)"
                @change="update({ key: event, value: ($event.target as HTMLInputElement).checked })"
              />
              <span
                >{{ t(`alerts.event.${event}`) }}
                <small class="settings-alerts-note">{{ eventNote(event) }}</small>
              </span>
            </label>
            <FieldError
              v-if="failureOf(event)"
              :id="eventFailureId(event)"
              role="alert"
              >{{ failureSentence(failureOf(event)) }}</FieldError
            >
            <FailureAnswer :failure="failureOf(event)" />
          </template>
        </div>
      </SettingsRow>

      <SettingsRow
        :label="t('alerts.contentLabel')"
        :hint="contentHint"
        :default-value="contentDefault"
        :failure="failureOf('content')"
        stack
      >
        <SelectionControl
          class="settings-alerts-control"
          mode="combobox"
          :model-value="settings.content"
          :options="contentOptions"
          :label="t('alerts.contentLabel')"
          @update:model-value="selectContent"
        />
        <div
          class="settings-alerts-examples"
          aria-live="polite"
        >
          <strong>{{ t('alerts.example.task') }}</strong>
          <span>{{ t('alerts.example.heading') }}</span>
          <span v-if="settings.content !== 'generic'">{{ t('alerts.example.item') }}</span>
          <span v-if="settings.content === 'prompt'">{{ t('alerts.example.question') }}</span>
          <strong>{{ t('alerts.example.quota') }}</strong>
          <span>{{ t('alerts.example.model') }}</span>
          <span
            ><template v-if="settings.content !== 'generic'"
              >{{ t('alerts.example.account') }} · </template
            >{{ t('alerts.example.use') }}</span
          >
          <span>{{ quotaHint }}</span>
        </div>
      </SettingsRow>

      <SettingsRow
        :label="t('alerts.readinessLabel')"
        stack
      >
        <div class="settings-alerts-control settings-alerts-line">
          <div
            class="settings-alerts-readiness"
            role="status"
          >
            <SemanticState
              class="settings-alerts-state"
              dimension="integration-health"
              :state="readinessState"
              :label="readinessText"
            />
            <span
              v-if="readinessNote"
              class="settings-alerts-detail"
              >{{ failureSentence(readinessNote) }}</span
            >
          </div>
          <VButton
            v-if="readiness"
            v-tooltip.name="recheckLabel"
            class="settings-alerts-recheck"
            size="compact"
            variant="ghost"
            :aria-label="recheckLabel"
            :aria-disabled="checkingMark"
            icon
            @click="recheck"
          >
            <VIcon name="refresh" />
          </VButton>
        </div>
        <FailureAnswer :failure="readinessNote" />
      </SettingsRow>

      <SettingsRow
        :label="t('alerts.testLabel')"
        :hint="t('alerts.testHint')"
      >
        <VButton
          class="settings-alerts-control settings-alerts-test"
          :aria-disabled="sendingMark"
          :aria-busy="sendingMark"
          @click="sendTest"
          >{{ testLabel }}</VButton
        >
        <span
          v-if="testOutcome?.code === 'ready'"
          class="settings-alerts-detail"
          role="status"
          >{{ t('alerts.testSent') }}</span
        >
        <FieldError
          v-else-if="testRefusal"
          class="settings-alerts-failure"
          role="alert"
          >{{ failureSentence(testRefusal) }}</FieldError
        >
        <FailureAnswer :failure="testRefusal" />
      </SettingsRow>
    </template>
  </SettingsGroup>
</template>

<style scoped>
.settings-alerts-examples {
  display: grid;
  gap: var(--space-1);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}

/* The rows' own inset, so the panel stands on the group's ground with air on every side,
   and a read under way puts its dots where the rows' labels will start. */
.settings-alerts-panel {
  padding: var(--space-4);
}

.settings-alerts-control {
  width: 100%;
  min-width: 0;
}

/* Only as wide as what they say: a press beside a switch or a button's words is not on it. */
.settings-alerts-switch,
.settings-alerts-retry,
.settings-alerts-test {
  justify-self: start;
  width: auto;
}

.settings-alerts-events {
  display: grid;
}

.settings-alerts-note {
  display: block;
  font: var(--font-detail);
}

/* The whole line takes the press, and the box stands on its first line however it wraps. */
.settings-alerts-event {
  display: flex;
  gap: var(--space-2);
  align-items: flex-start;
  min-height: var(--size-control-height);
  padding-block: var(--space-2);
  font: var(--font-detail);
  cursor: pointer;

  &.muted {
    color: var(--color-text-muted);
    cursor: default;
  }
}

.settings-alerts-box {
  flex: none;
  inline-size: var(--space-4);
  block-size: var(--space-4);
  margin: 0;
  font: inherit;
  translate: 0 calc((1lh - var(--space-4)) / 2);
}

/* The state and its way to ask again share a line where there is room for both. */
.settings-alerts-line {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-3);
  align-items: center;
}

.settings-alerts-readiness {
  display: grid;
  gap: var(--space-label-value);
  min-width: 0;
}

/* The words wrap: at a phone's width the longest would run off the sheet. */
.settings-alerts-state {
  min-width: 0;
  white-space: normal;
}

.settings-alerts-detail {
  color: var(--color-text-muted);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}
</style>
