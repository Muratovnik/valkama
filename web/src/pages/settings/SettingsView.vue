<script setup lang="ts">
import { computed, shallowRef, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import InstallationHealth from '@/pages/settings/components/InstallationHealth.vue'
import SettingsAccounts from '@/pages/settings/components/SettingsAccounts.vue'
import SettingsAlerts from '@/pages/settings/components/SettingsAlerts.vue'
import SettingsBackground from '@/pages/settings/components/SettingsBackground.vue'
import SettingsGeneral from '@/pages/settings/components/SettingsGeneral.vue'
import SettingsParticipation from '@/pages/settings/components/SettingsParticipation.vue'
import SettingsPrices from '@/pages/settings/components/SettingsPrices.vue'
import SettingsQuota from '@/pages/settings/components/SettingsQuota.vue'
import SettingsSheet from '@/pages/settings/components/SettingsSheet.vue'
import { DOCTOR_FIELDS } from '@/pages/settings/utils/doctorField.ts'
import type { DoctorField } from '@/pages/settings/utils/doctorField.ts'
import { SETTINGS_SECTIONS, settingsSection } from '@/pages/settings/utils/settingsSections.ts'
import type { SettingsSection } from '@/pages/settings/utils/settingsSections.ts'

import type { DoctorReport } from '@/shared/api/doctorApi.ts'
import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import { useDiagnosticsStore } from '@/shared/stores/diagnosticsStore.ts'
import { useModelPricesStore } from '@/shared/stores/modelPricesStore.ts'
import { useQuotaSettingsStore } from '@/shared/stores/quotaSettingsStore.ts'
import SegmentedControl from '@/shared/ui/SegmentedControl.vue'
import { useTabIds } from '@/shared/ui/tabIds.ts'
import TabPanel from '@/shared/ui/TabPanel.vue'

const props = defineProps<{
  locale: string
  primaryWriteScopeId: string | null
  section: string
  /** The space chosen in the scope choice, whose own values Participation shows; null for all. */
  space: PlanningSpaceRef | null
  query?: string
}>()
const emit = defineEmits<{
  locale: [locale: 'en' | 'ru']
  state: [state: Record<string, string | number | boolean>, mode?: 'push' | 'replace']
}>()
const { t } = useI18n()
const diagnostics = useDiagnosticsStore()
const activeSection = computed(() => settingsSection(props.section, props.query) ?? 'general')
const sectionOptions = computed(() =>
  SETTINGS_SECTIONS.map((value) => ({
    value,
    label: t(`settings.section.${value}`),
    signal:
      value === 'diagnostics' && diagnostics.unseen
        ? t('navigation.diagnosticsNew', { count: diagnostics.unseen })
        : undefined,
  })),
)
/**
 * The sections are tabs over the page. Diagnostics runs the installation's checks when it is
 * shown and takes a while to answer, and a section is an address too, so the arrows only walk
 * the tabs and Enter or Space opens one (WAI-ARIA APG, manual activation).
 */
const tabs = useTabIds()

const lastReport = shallowRef<DoctorReport | null>(null)
const pollStore = useQuotaSettingsStore()
const pricesStore = useModelPricesStore()
let returning = false

/** A report read before a remedy's write has held would still name what it mends. */
async function remediesSettled() {
  await Promise.all([pollStore.settled(), pricesStore.settled()])
}
function openField(field: DoctorField) {
  returning = true
  emit('state', { section: DOCTOR_FIELDS[field].section, query: field }, 'push')
}
function returnToReport() {
  returning = true
  emit('state', { section: 'diagnostics' }, 'replace')
}
function selectSection(section: SettingsSection) {
  returning = false
  emit('state', { section })
}
const quotaFocused = computed(() => props.query === 'quota-poll')
const pricesFocused = computed(() => props.query === 'price-update')
/** Where the shell draws the choice of the space, which Participation is read by. */
const scopeTarget = useTemplateRef<HTMLElement>('scopeTarget')

defineExpose({ scopeTarget })
</script>

<template>
  <section
    class="settings-page"
    :aria-label="t('settings.title')"
  >
    <header class="settings-page-head">
      <SegmentedControl
        class="settings-page-sections"
        activation="manual"
        :model-value="activeSection"
        :options="sectionOptions"
        :label="t('settings.sectionLabel')"
        :tabs="tabs"
        wrap
        @update:model-value="selectSection"
      />
    </header>

    <TabPanel
      class="settings-page-panel"
      :tabs="tabs"
      :value="activeSection"
    >
      <div
        v-show="activeSection === 'participation'"
        ref="scopeTarget"
        class="settings-page-scope"
      />
      <SettingsGeneral
        v-if="activeSection === 'general'"
        :locale="locale"
        @locale="(value) => emit('locale', value)"
      />
      <section
        v-else-if="activeSection === 'alerts'"
        :aria-label="t('settings.scope.installation')"
      >
        <SettingsSheet>
          <SettingsAlerts :locale="locale" />
        </SettingsSheet>
      </section>
      <section
        v-else-if="activeSection === 'accounts'"
        :aria-label="t('settings.scope.installation')"
      >
        <SettingsSheet>
          <SettingsQuota
            :focused="quotaFocused"
            @diagnostics="returnToReport"
          />
          <SettingsBackground />
          <SettingsAccounts />
        </SettingsSheet>
      </section>
      <section
        v-else-if="activeSection === 'prices'"
        :aria-label="t('settings.scope.installation')"
      >
        <SettingsSheet>
          <SettingsPrices
            :focused="pricesFocused"
            @diagnostics="returnToReport"
          />
        </SettingsSheet>
      </section>
      <InstallationHealth
        v-else-if="activeSection === 'diagnostics'"
        :previous="lastReport"
        :returning="returning"
        :before-check="remediesSettled"
        @checked="(report) => (lastReport = report)"
        @open-field="openField"
      />
      <KeepAlive>
        <SettingsParticipation
          v-if="activeSection === 'participation'"
          :space="space"
          :primary-write-scope-id="primaryWriteScopeId"
        />
      </KeepAlive>
    </TabPanel>
  </section>
</template>

<style scoped>
.settings-page {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-section);
  width: 100%;
  min-width: 0;
  color: var(--color-text);
}

.settings-page-head {
  position: sticky;
  inset-block-start: 0;
  z-index: 1;
  display: flex;
  min-width: 0;
  padding-block: var(--space-2);

  /* The room it keeps over itself while it stays in sight is part of the page's own at rest, so
     the sections stand as high here as the first row of any module. */
  margin-block-start: calc(-1 * var(--space-2));
  background: var(--color-canvas);
}

/* Over the section it is read by, not beside the sections: there it had no room up to a window of
   1024px, and opening the section pushed the page down by a row. */
.settings-page-scope {
  display: flex;
  min-inline-size: 0;
  max-inline-size: 18rem;
  min-block-size: var(--size-control-height);
  margin-block-end: var(--space-3);
}

.settings-page-panel {
  min-width: 0;
}
</style>
