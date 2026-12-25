<script setup lang="ts">
/**
 * One line of the installation report that is more than a pass: what was found and what follows
 * from it, and beside it, or under it where there is no room, the one thing to do.
 *
 * The thing to do is a press to the setting that mends it or a command to copy, never both. One
 * that is not enabled wears no mark by its name: nothing is wrong with it, and it says how it
 * stands where a passed check says it.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import DoctorCommand from '@/pages/settings/components/DoctorCommand.vue'
import DoctorTechnical from '@/pages/settings/components/DoctorTechnical.vue'
import SettingsRow from '@/pages/settings/components/SettingsRow.vue'
import { useDoctorWords } from '@/pages/settings/composables/useDoctorWords.ts'
import { doctorCommand } from '@/pages/settings/utils/doctorCommands.ts'
import { DOCTOR_FIELDS, doctorField } from '@/pages/settings/utils/doctorField.ts'
import type { DoctorField } from '@/pages/settings/utils/doctorField.ts'

import type { DoctorCheck } from '@/shared/api/doctorApi.ts'
import SemanticState from '@/shared/ui/SemanticState.vue'
import VButton from '@/shared/ui/VButton.vue'

const props = defineProps<{ check: DoctorCheck }>()
const emit = defineEmits<{ 'open-field': [field: DoctorField] }>()
const { t } = useI18n()
const words = useDoctorWords()

const TONES = { fail: 'unavailable', warn: 'degraded', unknown: 'degraded' } as const
const mark = computed(() => {
  const { status } = props.check
  if (status === 'off' || status === 'ok') return undefined
  const label = status === 'unknown' ? 'doctorView.unknown' : `health.overall.${status}`
  return { state: TONES[status], label: t(label) }
})
const subject = computed(() => words(props.check, 'title'))
const answer = computed(() => words(props.check, 'answer'))
/** A fault is said whole by its name, whose column is what a reader goes down. */
const title = computed(() =>
  mark.value && answer.value ? `${subject.value} — ${answer.value}` : subject.value,
)
const fix = computed(() => words(props.check, 'fix'))
const field = computed(() => doctorField(props.check.presentation.code))
/** Of what is only not enabled, the raw report adds something only where it alone says how. */
const technical = computed(
  () => mark.value || (props.check.fix && !field.value && !doctorCommand(props.check)),
)
</script>

<template>
  <SettingsRow
    class="health-finding"
    :data-check="check.id"
    :data-state="mark?.state"
    :label="title"
    :hint="words(check, 'detail')"
    stack
  >
    <template
      v-if="mark"
      #lead
    >
      <SemanticState
        class="health-finding-mark"
        dimension="integration-health"
        variant="dot"
        :state="mark.state"
        :label="mark.label"
      />
    </template>
    <div class="health-action">
      <SemanticState
        v-if="!mark"
        dimension="integration-health"
        state="not-observed"
        :label="answer || t('doctorView.off')"
        quiet
      />
      <p
        v-if="fix"
        class="health-fix"
      >
        {{ fix }}
      </p>
      <VButton
        v-if="field"
        class="doctor-open-field"
        size="compact"
        reach
        @click="emit('open-field', field)"
        >{{ t(`settings.diagnostics.${DOCTOR_FIELDS[field].press}`) }}</VButton
      >
      <DoctorCommand
        v-else
        :check="check"
      />
    </div>
    <template
      v-if="technical"
      #more
    >
      <DoctorTechnical :check="check" />
    </template>
  </SettingsRow>
</template>

<style scoped>
.health-action {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-2);
  justify-items: start;
  min-width: 0;
}

.health-fix {
  min-width: 0;
  margin: 0;
  font: var(--font-detail);
  overflow-wrap: anywhere;
}
</style>
