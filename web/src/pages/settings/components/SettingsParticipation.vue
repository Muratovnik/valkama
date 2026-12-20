<script setup lang="ts">
/**
 * The Participation tab of Settings: at which points an agent's decision waits for the owner,
 * the queue and the periods beside them, the labels' rules and where a space's launches run.
 *
 * It shows the shared values or those of the space chosen in the context bar, starting on the
 * space. A set gives every point and switch its value at once; when the rows match no set, no
 * set is chosen and the hint says in how many rows they differ from the nearest. In a space the
 * set gives each row a value of the space's own.
 *
 * Every row writes its own change as soon as it is made (`useParticipation`); the launch place
 * is the space's record and writes through its own queue (`useSpacePlace`), so a refusal of one
 * never takes the other back.
 */
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import ParticipationLabels from '@/pages/settings/components/ParticipationLabels.vue'
import ParticipationValueRow from '@/pages/settings/components/ParticipationValueRow.vue'
import SettingsGroup from '@/pages/settings/components/SettingsGroup.vue'
import SettingsRow from '@/pages/settings/components/SettingsRow.vue'
import SettingsScopeChoice from '@/pages/settings/components/SettingsScopeChoice.vue'
import SettingsScopedRow from '@/pages/settings/components/SettingsScopedRow.vue'
import SettingsSheet from '@/pages/settings/components/SettingsSheet.vue'
import { useParticipation } from '@/pages/settings/composables/useParticipation.ts'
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
import PlatformStatePanel from '@/shared/ui/PlatformStatePanel.vue'
import SegmentedControl from '@/shared/ui/SegmentedControl.vue'
import VButton from '@/shared/ui/VButton.vue'

const props = defineProps<{
  primaryWriteScopeId: string | null
  /** The space chosen in the context bar; null for all spaces. */
  space: PlanningSpaceRef | null
}>()

const { t } = useI18n()
const choice = ref<'global' | 'space'>('space')
// A new destination starts on its own values. Keep the per-space write queues alive.
watch([() => props.space?.data_scope_id, () => props.space?.space_key], () => {
  choice.value = 'space'
})
const scope = computed(() => (props.space === null ? 'global' : choice.value))
const spaces = useSpaceNames()
const scopeSpace = () => (scope.value === 'space' ? props.space : null)
const spaceLabel = computed(() =>
  props.space === null ? null : spaceKeyLabel(spaces.value, props.space),
)
const readOnly = computed(
  () =>
    scope.value === 'space' &&
    !inPrimaryStore(props.primaryWriteScopeId, props.space?.data_scope_id),
)
const scopeKey = computed(() => {
  const selected = scopeSpace()
  return selected === null ? '' : `${selected.data_scope_id}/${selected.space_key}`
})

const { participation, panelState, load, change, failedLabels, failureOf } =
  useParticipation(scopeSpace)
const spacePlace = useSpacePlace(() => props.space)

function changeParticipation(edit: ParticipationEdit, descriptionDraft?: string) {
  if (!readOnly.value) change(edit, descriptionDraft)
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
const timing = computed(
  () =>
    participation.value?.values.filter(
      (row) => !(PARTICIPATION_POINTS as readonly string[]).includes(row.key),
    ) ?? [],
)

const preset = computed(() => {
  const record = participation.value
  if (record === null) return null
  const values = Object.fromEntries(record.values.map((row) => [row.key, row.value]))
  return presetOf(values, record.sets)
})
const selectedPreset = computed(() => (preset.value?.count === 0 ? preset.value.nearest : null))
const setHint = computed(() => {
  const comparison = preset.value
  if (comparison === null) return ''
  const name = t(`settings.participation.set.names.${comparison.nearest}`)
  const { count } = comparison
  if (count === 0) return t('settings.participation.set.hint', { name })
  return [
    t('settings.scoped.customSet', { count }, count),
    t('settings.participation.set.closest', { name }),
  ].join(' · ')
})
const setOptions = computed(() =>
  PARTICIPATION_SETS.map((value) => ({
    value,
    label: t(`settings.participation.set.names.${value}`),
  })),
)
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
      <SettingsScopeChoice
        v-model="choice"
        :space="spaceLabel"
      />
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
        <SettingsScopedRow
          data-participation-row="set"
          scope="global"
          :label="t('settings.participation.set.label')"
          :hint="setHint"
          :own="selectedPreset"
          :failure="failureOf('set')"
          @update:own="(set) => changeParticipation({ set: set as ParticipationSet | null })"
        >
          <template #default="{ names, value, update }">
            <SegmentedControl
              :aria-describedby="names['aria-describedby']"
              :aria-labelledby="names['aria-labelledby']"
              :label="t('settings.participation.set.label')"
              :model-value="value"
              :options="setOptions"
              wrap
              @update:model-value="update"
            />
          </template>
        </SettingsScopedRow>
        <SettingsGroup :title="t('settings.participation.decides.title')">
          <ParticipationValueRow
            v-for="row in points"
            :key="row.key"
            :row="row"
            :scope="scope"
            :expected="preset?.expected[row.key]"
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
            :expected="preset?.expected[row.key]"
            :failure="failureOf(`key:${row.key}`)"
            @edit="(value) => changeParticipation({ key: row.key, value })"
          />
        </SettingsGroup>
        <ParticipationLabels
          :rules="participation.labels"
          :scope="scope"
          :known="spacePlace.labels.value"
          :failed-labels="failedLabels"
          :failure-of="(label) => failureOf(`label:${label}`)"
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
</style>
