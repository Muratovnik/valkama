<script setup lang="ts">
/**
 * What goes on while no window of Valkama is open: the desktop app's icon by the clock, which only
 * a page in the app can switch, and collecting usage and quota from login on, which belongs to
 * this computer's autostart entry. A switch this page cannot move is left out rather than shown
 * dead, and with neither the group is not there. Each row is `data-background`, by its switch.
 */
import { computed, onBeforeMount } from 'vue'
import { useI18n } from 'vue-i18n'

import SettingsGroup from '@/pages/settings/components/SettingsGroup.vue'
import SettingsRow from '@/pages/settings/components/SettingsRow.vue'
import { useKeptSwitches } from '@/pages/settings/composables/useKeptSwitches.ts'

import {
  fetchCollecting,
  fetchIconSwitches,
  saveCollecting,
  saveIconSwitches,
} from '@/shared/api/backgroundApi.ts'
import type { Collecting, IconSwitches } from '@/shared/api/backgroundApi.ts'
import ToggleSwitch from '@/shared/ui/ToggleSwitch.vue'

const { t } = useI18n()
const icon = useKeptSwitches<IconSwitches>(fetchIconSwitches, saveIconSwitches)
const collecting = useKeptSwitches<Collecting>(fetchCollecting, ({ on }) =>
  saveCollecting(on === true),
)

/** One row of the group: a switch that is off until the person turns it on. */
function row(
  name: 'collect' | 'mini' | 'tray',
  on: boolean,
  { failure }: { failure: typeof icon.failure },
  change: (on: boolean) => void,
) {
  const why = failure.value
  return {
    name,
    on,
    change,
    label: t(`settings.background.${name}.label`),
    hint: t(`settings.background.${name}.hint`),
    defaultValue: on ? t('settings.background.off') : undefined,
    failure: why
      ? t('settings.background.saveFailed', { reason: t(why.key, why.params ?? {}) })
      : '',
  }
}

const rows = computed(() => {
  const switches = icon.shown.value
  const entry = collecting.shown.value
  return [
    ...(switches ? [row('tray', switches.tray, icon, (tray) => icon.change({ tray }))] : []),
    // The small window lives by the icon, whose menu closes it.
    ...(switches?.tray ? [row('mini', switches.mini, icon, (mini) => icon.change({ mini }))] : []),
    ...(entry?.available
      ? [row('collect', entry.on, collecting, (on) => collecting.change({ on }))]
      : []),
  ]
})

onBeforeMount(() => {
  void icon.load()
  void collecting.load()
})
</script>

<template>
  <SettingsGroup
    v-if="rows.length"
    :title="t('settings.background.title')"
  >
    <SettingsRow
      v-for="{ name, on, change, label, hint, defaultValue, failure } in rows"
      :key="name"
      :data-background="name"
      :label="label"
      :hint="hint"
      :default-value="defaultValue"
      :failure="failure"
    >
      <ToggleSwitch
        class="settings-background-switch"
        :model-value="on"
        :label="label"
        :on-label="t('settings.background.on')"
        :off-label="t('settings.background.off')"
        @update:model-value="change"
      />
    </SettingsRow>
  </SettingsGroup>
</template>

<style scoped>
/* Only as wide as what it says: a press beside a switch is not on it. */
.settings-background-switch {
  justify-self: start;
}
</style>
