<script setup lang="ts">
/**
 * The owner's switch for the poll of the usage endpoint. It is off until the owner turns
 * it on, and the words beside it say why: the endpoint is undocumented, and Anthropic's
 * terms do not explicitly permit this use. The server starts or stops the poll when the
 * switch is written, so the screen only reads and writes the setting.
 */
import { computed, onMounted, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import SettingsGroup from '@/pages/settings/components/SettingsGroup.vue'
import SettingsRow from '@/pages/settings/components/SettingsRow.vue'

import { uiError, uiLoading } from '@/shared/api/platformUiState.ts'
import type { PlatformUiState } from '@/shared/api/platformUiState.ts'
import { fetchQuotaSettings, saveQuotaSettings } from '@/shared/api/quotaApi.ts'
import type { QuotaSettings } from '@/shared/api/quotaApi.ts'
import { failureMessage, typedFailure } from '@/shared/api/typedFailure.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import PlatformStatePanel from '@/shared/ui/PlatformStatePanel.vue'
import ToggleSwitch from '@/shared/ui/ToggleSwitch.vue'
import VButton from '@/shared/ui/VButton.vue'

const props = defineProps<{ focused?: boolean }>()
const emit = defineEmits<{ diagnostics: []; writing: [write: Promise<void>] }>()
const { t } = useI18n()
const control = useTemplateRef<InstanceType<typeof ToggleSwitch>>('control')
const group = useTemplateRef<InstanceType<typeof SettingsGroup>>('group')
const enteredFrom = typeof document === 'undefined' ? null : document.activeElement
/** What is shown is what was asked for last; `saved` is what the server last confirmed. */
const shown = shallowRef<QuotaSettings | null>(null)
let saved: QuotaSettings | null = null
const loadFailed = ref(false)
const failure = ref('')
/** Writes go one after another, so an older one cannot land last. */
let writes: Promise<void> = Promise.resolve()
let latestWrite = 0

const panelState = computed<PlatformUiState<true>>(() =>
  loadFailed.value ? uiError(t('settings.quotaPoll.loadFailed')) : uiLoading(),
)

async function load() {
  loadFailed.value = false
  try {
    saved = await fetchQuotaSettings()
    shown.value = saved
  } catch {
    loadFailed.value = true
  }
}

function setPoll(poll: boolean) {
  if (shown.value === null) return
  const write = ++latestWrite
  shown.value = { poll }
  failure.value = ''
  writes = writes.then(async () => {
    try {
      saved = await saveQuotaSettings({ poll })
      if (write === latestWrite) shown.value = saved
    } catch (error) {
      // A later press carries its own write and answers for itself.
      if (write !== latestWrite) return
      shown.value = saved
      const message = failureMessage(typedFailure(error))
      failure.value = t('settings.quotaPoll.saveFailed', {
        reason: t(message.key, message.params ?? {}),
      })
    }
  })
  emit('writing', writes)
}

// A deep link focuses the control after its value arrives. A reader who moved
// somewhere else while it loaded keeps that focus. A failed read offers its Retry.
watch(
  [() => props.focused, () => shown.value !== null, loadFailed],
  () => {
    if (!props.focused) return
    const root = group.value?.$el as HTMLElement | undefined
    const active = document.activeElement
    if (active && active !== document.body && active !== enteredFrom && !root?.contains(active))
      return
    const next =
      control.value?.$el ??
      (loadFailed.value ? root?.querySelector('.settings-quota-panel button') : null)
    if (next instanceof HTMLElement) placeFocus(next)
  },
  { flush: 'post' },
)

onMounted(load)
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
      v-if="!shown"
      class="settings-quota-panel"
    >
      <PlatformStatePanel
        :state="panelState"
        compact
        @retry="load"
      />
    </div>
    <SettingsRow
      v-else
      :label="t('settings.quotaPoll.label')"
      :hint="t('settings.quotaPoll.hint')"
      :failure="failure"
    >
      <ToggleSwitch
        ref="control"
        class="settings-quota-switch"
        :model-value="shown.poll"
        :label="t('settings.quotaPoll.label')"
        :on-label="t('settings.quotaPoll.on')"
        :off-label="t('settings.quotaPoll.off')"
        @update:model-value="setPoll"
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
