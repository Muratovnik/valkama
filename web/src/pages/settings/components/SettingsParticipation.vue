<script setup lang="ts">
/**
 * The Participation tab of Settings: at which points an agent's decision waits for the owner,
 * the queue and the periods beside them, the labels' rules and where a space's launches run.
 *
 * It shows the shared values, or those of the space chosen at the top of the section. A set gives every point and switch its value at once; when the rows match no set, no
 * set is chosen and the hint says in how many rows they differ from the nearest. In a space the
 * set gives each row a value of the space's own.
 *
 * What the two deciders mean stands once, under the group's name, not under each of its rows. The
 * conditions of the triage reminder stand set in under its switch, and only while it is on.
 *
 * Browsing sets only previews their effect. Applying one writes through the same scope
 * queue as an individual row (`useParticipation`). The launch place
 * is the space's record and writes through its own queue (`useSpacePlace`), so a refusal of one
 * never takes the other back.
 */
import {
  computed,
  nextTick,
  onActivated,
  onDeactivated,
  ref,
  useId,
  useTemplateRef,
  watch,
} from 'vue'
import { useI18n } from 'vue-i18n'

import ParticipationLabels from '@/pages/settings/components/ParticipationLabels.vue'
import ParticipationValueRow from '@/pages/settings/components/ParticipationValueRow.vue'
import SettingsGroup from '@/pages/settings/components/SettingsGroup.vue'
import SettingsRow from '@/pages/settings/components/SettingsRow.vue'
import SettingsScopeNote from '@/pages/settings/components/SettingsScopeNote.vue'
import SettingsSheet from '@/pages/settings/components/SettingsSheet.vue'
import { useParticipation } from '@/pages/settings/composables/useParticipation.ts'
import type { LabelRule } from '@/pages/settings/composables/useParticipation.ts'
import { useSpacePlace } from '@/pages/settings/composables/useSpacePlace.ts'
import { presetOf } from '@/pages/settings/utils/settingPresets.ts'

import { PARTICIPATION_POINTS, PARTICIPATION_SETS } from '@/shared/api/participationApi.ts'
import type {
  LaunchPlace,
  ParticipationEdit,
  ParticipationSet,
} from '@/shared/api/participationApi.ts'
import { LAUNCH_PLACES } from '@/shared/api/planningSpaceModel.ts'
import { inPrimaryStore } from '@/shared/api/platformPlanningRefs.ts'
import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import { focusOnNothing } from '@/shared/lib/focusRight.ts'
import { moveFocus } from '@/shared/lib/moveFocus.ts'
import { spaceKeyLabel, useSpaceNames } from '@/shared/lib/spaceNames.ts'
import { useUndoNotice } from '@/shared/lib/undoNotice.ts'
import PlatformStatePanel from '@/shared/ui/PlatformStatePanel.vue'
import SegmentedControl from '@/shared/ui/SegmentedControl.vue'
import VButton from '@/shared/ui/VButton.vue'

const props = defineProps<{
  primaryWriteScopeId: string | null
  /** The space chosen in the scope choice; null for all spaces. */
  space: PlanningSpaceRef | null
}>()

const { t } = useI18n()
const scope = computed(() => (props.space === null ? 'global' : 'space'))
const spaces = useSpaceNames()
const spaceLabel = computed(() =>
  props.space === null ? null : spaceKeyLabel(spaces.value, props.space),
)
const readOnly = computed(
  () =>
    scope.value === 'space' &&
    !inPrimaryStore(props.primaryWriteScopeId, props.space?.data_scope_id),
)
const scopeKey = computed(() => {
  const { space } = props
  return space === null ? '' : `${space.data_scope_id}/${space.space_key}`
})

const chosenSpace = () => props.space
const { participation, panelState, load, change, dropRule, failedLabels, failureOf } =
  useParticipation(chosenSpace)
const sayUndoable = useUndoNotice()
/** The rules are kept in the primary store, for the work of its spaces. */
const ownSpaces = computed(() =>
  spaces.value.filter((one) => inPrimaryStore(props.primaryWriteScopeId, one.data_scope_id)),
)
const spacePlace = useSpacePlace(chosenSpace, () => ownSpaces.value)
let returning = false
onDeactivated(() => {
  returning = true
})
onActivated(() => {
  if (!returning) return
  void load()
  void spacePlace.load()
})

function changeParticipation(edit: ParticipationEdit, descriptionDraft?: string) {
  if (!readOnly.value) change(edit, descriptionDraft)
}

function dropLabelRule(rule: LabelRule) {
  if (readOnly.value) return
  const words = props.space
    ? 'settings.participation.labels.sharedAgain'
    : 'settings.participation.labels.removed'
  dropRule(rule, (putBack) => sayUndoable(t(words, { label: rule.label }), putBack))
}

function choosePlace(place: LaunchPlace) {
  if (!readOnly.value) spacePlace.choose(place)
}

const points = computed(
  () =>
    participation.value?.values.filter((row) =>
      (PARTICIPATION_POINTS as readonly string[]).includes(row.key),
    ) ?? [],
)
/** What the triage reminder waits for: rows of its switch, with nothing to say while it is off. */
const REMINDER_ROWS: ReadonlySet<string> = new Set(['triage_age_days', 'triage_count'])
const timing = computed(() => {
  const values = participation.value?.values ?? []
  const reminds = values.find((row) => row.key === 'triage_reminder')?.value !== 'off'
  return values
    .filter((row) => !(PARTICIPATION_POINTS as readonly string[]).includes(row.key))
    .map((row) => ({ ...row, setIn: REMINDER_ROWS.has(row.key) }))
    .filter((row) => reminds || !row.setIn)
})

const preset = computed(() => {
  const record = participation.value
  if (record === null) return null
  const values = Object.fromEntries(record.values.map((row) => [row.key, row.value]))
  return presetOf(values, record.sets)
})
const selectedPreset = computed(() => (preset.value?.count === 0 ? preset.value.nearest : null))
const preview = ref<ParticipationSet | null>(null)
watch(scopeKey, () => {
  preview.value = null
})
const candidate = computed(() => preview.value ?? selectedPreset.value)
const impactId = useId()
const applyLabel = computed(() =>
  scope.value === 'global'
    ? t('settings.participation.set.apply')
    : t('settings.participation.set.applySpace', { space: spaceLabel.value }),
)
const impact = computed(() => {
  const record = participation.value
  if (!record || !candidate.value) return null
  const set = record.sets[candidate.value]
  const changes: string[] = []
  let inherited = 0
  for (const row of record.values) {
    const next = set[row.key]
    if (next === undefined) continue
    if (scope.value === 'space' && !row.own) inherited++
    if (next === row.value) continue
    const point = next === 'agent' || next === 'human'
    const name = point
      ? t(`settings.participation.points.${row.key}`)
      : t(`settings.participation.switches.${row.key}.label`)
    const words = (value: string | number) =>
      t(point ? `settings.participation.deciders.${value}` : `settings.participation.${value}`)
    changes.push(`${name} · ${words(row.value)} → ${words(next)}`)
  }
  return { changes, inherited }
})
const canApply = computed(
  () =>
    !readOnly.value &&
    impact.value !== null &&
    (impact.value.inherited > 0 || impact.value.changes.length > 0),
)
/** What a set would change is said once one is picked; the set in force has nothing to say. */
const impactShown = computed(() => preview.value !== null && canApply.value)
const setRow = useTemplateRef<{ $el: HTMLElement }>('setRow')
/** The press leaves with what it applied: the set it chose takes the focus on. */
async function applySet() {
  if (!canApply.value || !candidate.value) return
  changeParticipation({ set: candidate.value })
  preview.value = null
  await nextTick()
  const chosen = setRow.value?.$el.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')
  if (chosen && focusOnNothing()) moveFocus(chosen)
}
const setHint = computed(() => {
  const comparison = preset.value
  if (comparison === null) return ''
  const name = t(`settings.participation.set.names.${comparison.nearest}`)
  const { count } = comparison
  return count === 0
    ? t('settings.participation.set.hint', { name })
    : t('settings.participation.set.differs', { count, name }, count)
})
/** What the nearest set gives a row that differs from it, and that set's name. */
function expectedOf(key: string) {
  const value = preset.value?.expected[key]
  return !preset.value || value === undefined
    ? undefined
    : { value, set: t(`settings.participation.set.names.${preset.value.nearest}`) }
}
/** Values that match no set stand on a segment of their own: with none lit they read as unset. */
const OWN = 'custom'
const setOptions = computed(() =>
  [...PARTICIPATION_SETS, ...(preset.value?.count ? [OWN] : [])].map((value) => ({
    value,
    label: t(`settings.participation.set.names.${value}`),
  })),
)
const setShown = computed(() => candidate.value ?? (preset.value ? OWN : null))
/** The values as they stand are what a pick of another set is taken back to. */
function pickSet(value: string) {
  preview.value = PARTICIPATION_SETS.find((set) => set === value) ?? null
}
const launchHint = computed(() => {
  const place = spacePlace.place.value
  return place === null ? '' : t(`settings.participation.launch.hints.${place}`)
})
const launchFailure = computed(
  () =>
    spacePlace.failure.value ||
    (spacePlace.loadFailed.value ? t('settings.participation.launch.loadFailed') : ''),
)

const launchRow = useTemplateRef<{ $el: HTMLElement }>('launchRow')
const retry = useTemplateRef<{ $el: HTMLElement }>('retry')
async function retryPlace() {
  const row = launchRow.value?.$el
  const held = document.activeElement === retry.value?.$el
  const key = scopeKey.value
  await spacePlace.load()
  await nextTick()
  if (!held || key !== scopeKey.value || !row?.isConnected || !focusOnNothing()) return
  const target =
    retry.value?.$el ?? row.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')
  if (target) moveFocus(target)
}
const placeOptions = computed(() =>
  LAUNCH_PLACES.map((value) => ({
    value,
    label: t(`settings.participation.launch.places.${value}`),
    disabled: readOnly.value,
  })),
)
</script>

<template>
  <section
    class="settings-participation"
    :aria-label="t('settings.section.participation')"
  >
    <SettingsSheet>
      <SettingsScopeNote :space="spaceLabel" />
      <p
        v-if="readOnly"
        class="settings-participation-readonly"
        role="status"
      >
        {{ t('settings.scoped.scope.readOnly') }}
      </p>
      <div
        v-if="!participation || panelState.status === 'error'"
        class="settings-participation-panel"
      >
        <PlatformStatePanel
          outline="fields"
          :state="panelState"
          compact
          reason-as-title
          @retry="load"
        />
      </div>
      <fieldset
        v-if="participation"
        :key="scopeKey"
        class="settings-participation-fields"
        :disabled="readOnly"
      >
        <SettingsRow
          ref="setRow"
          data-participation-row="set"
          :label="t('settings.participation.set.label')"
          :hint="setHint"
          :failure="failureOf('set')"
          stack
        >
          <SegmentedControl
            class="settings-participation-choice"
            :label="t('settings.participation.set.label')"
            :model-value="setShown"
            :options="setOptions"
            wrap
            @update:model-value="pickSet"
          />
          <template v-if="impact && impactShown">
            <div
              :id="impactId"
              class="settings-participation-impact"
              aria-live="polite"
            >
              <span
                v-for="line in impact.changes"
                :key="line"
                >{{ line }}</span
              >
              <span v-if="impact.inherited">{{
                t('settings.participation.set.pin', { count: impact.inherited })
              }}</span>
              <span>{{ t('settings.participation.set.unchanged') }}</span>
            </div>
            <VButton
              class="settings-participation-choice"
              size="compact"
              variant="primary"
              :aria-describedby="impactId"
              @click="applySet"
              >{{ applyLabel }}</VButton
            >
          </template>
        </SettingsRow>
        <SettingsGroup :title="t('settings.participation.decides.title')">
          <template #note>
            <p
              class="settings-participation-note"
              data-part="deciders-note"
            >
              {{ t('settings.participation.decides.note') }}
            </p>
          </template>
          <ParticipationValueRow
            v-for="row in points"
            :key="row.key"
            :row="row"
            :scope="scope"
            :expected="expectedOf(row.key)"
            :failure="failureOf(`key:${row.key}`)"
            @edit="(value) => changeParticipation({ key: row.key, value })"
          />
        </SettingsGroup>
        <SettingsGroup :title="t('settings.participation.timing.title')">
          <ParticipationValueRow
            v-for="row in timing"
            :key="row.key"
            :row="row"
            :scope="scope"
            :set-in="row.setIn"
            :expected="expectedOf(row.key)"
            :failure="failureOf(`key:${row.key}`)"
            @edit="(value) => changeParticipation({ key: row.key, value })"
          />
        </SettingsGroup>
        <ParticipationLabels
          :rules="participation.labels"
          :scope="scope"
          :known="spacePlace.labels.value"
          :known-read="spacePlace.labelsRead.value"
          :failed-labels="failedLabels"
          :failure-of="(label) => failureOf(`label:${label}`)"
          @drop="dropLabelRule"
          @edit="changeParticipation"
        />
      </fieldset>
      <SettingsGroup
        v-if="scope === 'space'"
        :title="t('settings.participation.launch.title')"
      >
        <SettingsRow
          ref="launchRow"
          data-participation-row="launch"
          :label="t('settings.participation.launch.label')"
          :hint="launchHint"
          :failure="launchFailure"
        >
          <SegmentedControl
            v-if="spacePlace.place.value !== null"
            class="settings-participation-choice"
            :label="t('settings.participation.launch.label')"
            :model-value="spacePlace.place.value"
            :options="placeOptions"
            wrap
            @update:model-value="choosePlace"
          />
          <VButton
            v-if="spacePlace.loadFailed.value"
            ref="retry"
            class="settings-participation-retry"
            variant="secondary"
            size="compact"
            @click="retryPlace"
          >
            {{ t('platform.actions.retry') }}
          </VButton>
        </SettingsRow>
      </SettingsGroup>
    </SettingsSheet>
  </section>
</template>

<style scoped>
.settings-participation {
  /* The four Russian preset names need more than three fifths of the row at 1280px.
     Give every control the same wider track, including the scope and launch choices. */
  --settings-row-columns: minmax(0, 1fr) minmax(0, 2fr);

  width: 100%;
  min-width: 0;
}

.settings-participation-fields {
  min-width: 0;
  padding: 0;
  margin: 0;
  border: 0;
}

.settings-participation-readonly,
.settings-participation-panel {
  padding: var(--space-4);
}

.settings-participation-retry {
  justify-self: start;
}

.settings-participation-note {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.settings-participation-choice {
  justify-self: start;
  min-width: 0;
  max-width: 100%;
}

.settings-participation-impact {
  display: grid;
  gap: var(--space-1);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}
</style>
