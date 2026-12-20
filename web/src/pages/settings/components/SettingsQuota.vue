<script setup lang="ts">
/**
 * The owner's switch for the poll of the usage endpoint. It is off until the owner turns
 * it on, and the words beside it say why: the endpoint is undocumented, and Anthropic's
 * terms do not explicitly permit this use. The server starts or stops the poll when the
 * switch is written, so the screen only reads and writes the setting.
 */
import { storeToRefs } from 'pinia'
import { computed, onBeforeMount, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import SettingsGroup from '@/pages/settings/components/SettingsGroup.vue'
import SettingsRow from '@/pages/settings/components/SettingsRow.vue'

import { uiError, uiLoading } from '@/shared/api/platformUiState.ts'
import type { PlatformUiState } from '@/shared/api/platformUiState.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import { useQuotaSettingsStore } from '@/shared/stores/quotaSettingsStore.ts'
import { useLoadingPresence } from '@/shared/ui/loadingPresence.ts'
import PlatformStatePanel from '@/shared/ui/PlatformStatePanel.vue'
import ToggleSwitch from '@/shared/ui/ToggleSwitch.vue'
import VButton from '@/shared/ui/VButton.vue'

const props = defineProps<{ focused?: boolean }>()
const emit = defineEmits<{ diagnostics: [] }>()
const { t } = useI18n()
const control = useTemplateRef<InstanceType<typeof ToggleSwitch>>('control')
const group = useTemplateRef<InstanceType<typeof SettingsGroup>>('group')
const enteredFrom = typeof document === 'undefined' ? null : document.activeElement
const pollStore = useQuotaSettingsStore()
const { shown, loadFailed } = storeToRefs(pollStore)
const pollDefault = computed(() => (shown.value?.poll ? t('settings.quotaPoll.off') : undefined))
// Keep the panel until its visible wait has finished. Both the switch and Retry
// must exist before a deep link can give them focus.
const { held } = useLoadingPresence(() => shown.value === null && !loadFailed.value)
const panelState = computed<PlatformUiState<true>>(() =>
  loadFailed.value && !held.value ? uiError(t('settings.quotaPoll.loadFailed')) : uiLoading(),
)
const failure = computed(() => {
  const message = pollStore.failure
  return message
    ? t('settings.quotaPoll.saveFailed', {
        reason: t(message.key, message.params ?? {}),
      })
    : ''
})

// A deep link focuses the control after its value arrives. A reader who moved
// somewhere else while it loaded keeps that focus. A failed read offers its Retry.
watch(
  [() => props.focused, () => shown.value !== null, loadFailed, held],
  () => {
    if (!props.focused || held.value) return
    const root = group.value?.$el as HTMLElement | undefined
    const active = document.activeElement
    if (active && active !== document.body && active !== enteredFrom) return
    const next =
      control.value?.$el ??
      (loadFailed.value ? root?.querySelector('.settings-quota-panel button') : null)
    if (next instanceof HTMLElement) placeFocus(next)
  },
  { flush: 'post' },
)

onBeforeMount(pollStore.load)
</script>

<template>
  <SettingsGroup
    ref="group"
    :title="t('settings.quotaPoll.title')"
  >
    <template
      v-if="focused"
      #note
    >
      <VButton
        size="compact"
        class="quota-return"
        @click="emit('diagnostics')"
        >{{ t('settings.diagnostics.returnCheck') }}</VButton
      >
    </template>
    <div
      v-if="!shown || held"
      class="settings-quota-panel"
    >
      <PlatformStatePanel
        :key="panelState.status"
        :state="panelState"
        compact
        @retry="pollStore.load"
      />
    </div>
    <SettingsRow
      v-else
      :label="t('settings.quotaPoll.label')"
      :hint="t('settings.quotaPoll.hint')"
      :default-value="pollDefault"
      :failure="failure"
    >
      <ToggleSwitch
        ref="control"
        class="settings-quota-switch"
        :model-value="shown.poll"
        :label="t('settings.quotaPoll.label')"
        :on-label="t('settings.quotaPoll.on')"
        :off-label="t('settings.quotaPoll.off')"
        @update:model-value="pollStore.setPoll"
      />
    </SettingsRow>
  </SettingsGroup>
</template>

<style scoped>
/* The rows' own inset, as the alerts group gives its panel. */
.settings-quota-panel {
  padding: var(--space-4);
}

.quota-return {
  justify-self: start;
}

/* Only as wide as what it says: a press beside a switch is not on it. */
.settings-quota-switch {
  justify-self: start;
}
</style>
