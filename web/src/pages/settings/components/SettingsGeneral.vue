<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import SettingsAccounts from '@/pages/settings/components/SettingsAccounts.vue'
import SettingsAlerts from '@/pages/settings/components/SettingsAlerts.vue'
import SettingsGroup from '@/pages/settings/components/SettingsGroup.vue'
import SettingsKindColors from '@/pages/settings/components/SettingsKindColors.vue'
import SettingsOpening from '@/pages/settings/components/SettingsOpening.vue'
import SettingsQuota from '@/pages/settings/components/SettingsQuota.vue'
import SettingsRow from '@/pages/settings/components/SettingsRow.vue'
import SettingsSheet from '@/pages/settings/components/SettingsSheet.vue'

import { DEFAULT_SETTINGS } from '@/shared/lib/settings.ts'
import { STATE_NAMINGS } from '@/shared/lib/stateNames.ts'
import type { StateNaming } from '@/shared/lib/stateNames.ts'
import { useSettingsStore } from '@/shared/stores/settingsStore.ts'
import type { ChoiceOption } from '@/shared/ui/choiceControls.ts'
import SelectionControl from '@/shared/ui/SelectionControl.vue'
import ToggleSwitch from '@/shared/ui/ToggleSwitch.vue'

defineProps<{ locale: string; quotaFocused?: boolean }>()
const emit = defineEmits<{
  diagnostics: []
  locale: [locale: 'en' | 'ru']
}>()
const { t } = useI18n()
const { settings } = storeToRefs(useSettingsStore())

function switchDefault(key: 'executionTab' | 'agentProgress') {
  const initial = DEFAULT_SETTINGS[key]
  if (settings.value[key] === initial) return undefined
  return t(`settings.${key}.${initial ? 'on' : 'off'}`)
}
const stateNamesDefault = computed(() =>
  settings.value.stateNames === DEFAULT_SETTINGS.stateNames
    ? undefined
    : t(`settings.stateNames.${DEFAULT_SETTINGS.stateNames}`),
)

const languageOptions = computed<ChoiceOption[]>(() => [
  { value: 'ru', label: t('language.ru'), icon: 'language' },
  { value: 'en', label: t('language.en'), icon: 'language' },
])

const stateNamingOptions = computed<ChoiceOption[]>(() =>
  STATE_NAMINGS.map((value) => ({ value, label: t(`settings.stateNames.${value}`) })),
)

function chooseStateNaming(value: string) {
  settings.value.stateNames = value as StateNaming
}

function emitLocale(value: string) {
  emit('locale', value === 'ru' ? 'ru' : 'en')
}
</script>

<template>
  <section
    class="settings-general"
    :aria-label="t('settings.section.general')"
  >
    <section
      class="settings-general-scope"
      :aria-label="t('settings.scope.client')"
    >
      <p class="settings-general-scope-label">{{ t('settings.scope.client') }}</p>
      <SettingsSheet>
        <SettingsGroup
          class="settings-general-group"
          :title="t('settings.interface')"
        >
          <SettingsRow
            :label="t('language.label')"
            :hint="t('settings.languageHint')"
          >
            <SelectionControl
              class="settings-general-control"
              mode="combobox"
              :model-value="locale"
              :options="languageOptions"
              :label="t('language.label')"
              @update:model-value="emitLocale"
            />
          </SettingsRow>
          <SettingsRow
            :label="t('settings.stateNames.label')"
            :hint="t('settings.stateNames.hint')"
            :default-value="stateNamesDefault"
          >
            <SelectionControl
              class="settings-general-control"
              mode="combobox"
              :model-value="settings.stateNames"
              :options="stateNamingOptions"
              :label="t('settings.stateNames.label')"
              @update:model-value="chooseStateNaming"
            />
          </SettingsRow>
          <SettingsRow
            :label="t('settings.executionTab.label')"
            :hint="t('settings.executionTab.hint')"
            :default-value="switchDefault('executionTab')"
          >
            <ToggleSwitch
              class="settings-general-switch"
              :model-value="settings.executionTab"
              :label="t('settings.executionTab.label')"
              :on-label="t('settings.executionTab.on')"
              :off-label="t('settings.executionTab.off')"
              @update:model-value="settings.executionTab = $event"
            />
          </SettingsRow>
          <SettingsRow
            :label="t('settings.agentProgress.label')"
            :hint="t('settings.agentProgress.hint')"
            :default-value="switchDefault('agentProgress')"
          >
            <ToggleSwitch
              v-model="settings.agentProgress"
              class="settings-general-switch"
              :label="t('settings.agentProgress.label')"
              :on-label="t('settings.agentProgress.on')"
              :off-label="t('settings.agentProgress.off')"
            />
          </SettingsRow>
        </SettingsGroup>

        <SettingsKindColors class="settings-general-group" />

        <SettingsOpening class="settings-general-group" />
      </SettingsSheet>
    </section>
    <section
      class="settings-general-scope"
      :aria-label="t('settings.scope.installation')"
    >
      <p class="settings-general-scope-label">{{ t('settings.scope.installation') }}</p>
      <SettingsSheet>
        <SettingsAlerts
          class="settings-general-group"
          :locale="locale"
        />
        <SettingsAccounts class="settings-general-group" />
        <SettingsQuota
          class="settings-general-group"
          :focused="quotaFocused"
          @diagnostics="emit('diagnostics')"
        />
      </SettingsSheet>
    </section>
  </section>
</template>

<style scoped>
.settings-general {
  display: grid;
  gap: var(--space-section);
  width: 100%;
  min-width: 0;
}

.settings-general-scope {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
}

.settings-general-scope-label {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-label);
}

.settings-general-group + .settings-general-group {
  border-top: 1px solid var(--color-rule-strong);
}

.settings-general-control {
  width: 100%;
  min-width: 0;
}

/* Only as wide as what it says: a press beside a switch is not on it. */
.settings-general-switch {
  justify-self: start;
}
</style>
