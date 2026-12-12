<script setup lang="ts">
import { computed, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'

import InstallationHealth from '@/pages/settings/components/InstallationHealth.vue'
import SettingsGeneral from '@/pages/settings/components/SettingsGeneral.vue'
import SettingsParticipation from '@/pages/settings/components/SettingsParticipation.vue'
import { QUOTA_POLL_FIELD } from '@/pages/settings/utils/doctorField.ts'

import type { DoctorReport } from '@/shared/api/doctorApi.ts'
import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import SegmentedControl from '@/shared/ui/SegmentedControl.vue'
import { useTabIds } from '@/shared/ui/tabIds.ts'
import TabPanel from '@/shared/ui/TabPanel.vue'

type SettingsSection = 'general' | 'participation' | 'diagnostics'

const props = defineProps<{
  locale: string
  primaryWriteScopeId: string | null
  section: string
  /** The space chosen in the context bar, whose own values Participation shows; null for all. */
  space: PlanningSpaceRef | null
  query?: string
}>()
const emit = defineEmits<{
  locale: [locale: 'en' | 'ru']
  state: [state: Record<string, string | number | boolean>, mode?: 'push' | 'replace']
}>()
const { t } = useI18n()
const sectionIds: readonly SettingsSection[] = ['general', 'participation', 'diagnostics']
const activeSection = computed<SettingsSection>(() =>
  sectionIds.includes(props.section as SettingsSection)
    ? (props.section as SettingsSection)
    : 'general',
)
const sectionOptions = computed(() =>
  sectionIds.map((value) => ({ value, label: t(`settings.section.${value}`) })),
)
/**
 * The sections are tabs over the page. Diagnostics runs the installation's checks when it is
 * shown and takes a while to answer, and a section is an address too, so the arrows only walk
 * the tabs and Enter or Space opens one (WAI-ARIA APG, manual activation).
 */
const tabs = useTabIds()

const lastReport = shallowRef<DoctorReport | null>(null)
let pendingSetting = Promise.resolve()
const waitForSetting = () => pendingSetting
const rememberWrite = (write: Promise<void>) => {
  pendingSetting = write
}
let returning = false

function openField() {
  returning = true
  emit('state', { section: 'general', query: QUOTA_POLL_FIELD }, 'push')
}
function returnToReport() {
  returning = true
  emit('state', { section: 'diagnostics' }, 'replace')
}
function selectSection(section: SettingsSection) {
  returning = false
  emit('state', { section })
}
const quotaFocused = computed(() => props.query === QUOTA_POLL_FIELD)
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
      <SettingsGeneral
        v-if="activeSection === 'general'"
        :locale="locale"
        :quota-focused="quotaFocused"
        @quota-write="rememberWrite"
        @diagnostics="returnToReport"
        @locale="(value) => emit('locale', value)"
      />
      <SettingsParticipation
        v-else-if="activeSection === 'participation'"
        :space="space"
        :primary-write-scope-id="primaryWriteScopeId"
      />
      <InstallationHealth
        v-else
        :previous="lastReport"
        :returning="returning"
        :before-check="waitForSetting"
        @checked="(report) => (lastReport = report)"
        @open-field="openField"
      />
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
  flex-wrap: wrap;
  gap: var(--space-3) var(--size-column-gutter);
  justify-content: flex-start;
  align-items: center;
  min-width: 0;
  padding-block: var(--space-2);
  background: var(--color-canvas);
}

.settings-page-panel {
  min-width: 0;
}
</style>
