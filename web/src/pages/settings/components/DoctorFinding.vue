<script setup lang="ts">
/**
 * One line of the installation report that is more than a pass: what was found and what follows
 * from it, and beside it, or under it where there is no room, the one thing to do.
 *
 * The thing to do is a press to the setting that mends it or a command to copy, never both. One
 * that is not enabled wears no mark: nothing is wrong with it.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import DoctorCommand from '@/pages/settings/components/DoctorCommand.vue'
import DoctorTechnical from '@/pages/settings/components/DoctorTechnical.vue'
import { useDoctorWords } from '@/pages/settings/composables/useDoctorWords.ts'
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
const fix = computed(() => words(props.check, 'fix'))
const field = computed(() => doctorField(props.check.presentation.code))
</script>

<template>
  <li
    class="health-finding"
    :data-check="check.id"
  >
    <div class="health-found">
      <div
        class="health-finding-state"
        :data-state="mark?.state"
      >
        <SemanticState
          v-if="mark"
          dimension="integration-health"
          variant="dot"
          :state="mark.state"
          :label="mark.label"
        />
        <strong class="health-finding-title">{{ words(check, 'title') }}</strong>
      </div>
      <p class="health-detail">{{ words(check, 'detail') }}</p>
    </div>
    <div class="health-action">
      <p
        v-if="fix"
        class="health-fix"
      >
        {{ fix }}
      </p>
      <VButton
        v-if="field"
        class="doctor-open-field"
        reach
        size="compact"
        @click="emit('open-field', field)"
        >{{ t(`settings.diagnostics.${DOCTOR_FIELDS[field].press}`) }}</VButton
      >
      <DoctorCommand
        v-else
        :check="check"
      />
    </div>
    <DoctorTechnical
      class="health-finding-technical"
      :check="check"
    />
  </li>
</template>

<style scoped>
/* Read left to right: what is wrong and what it costs, then what to do. Each column keeps its
   edge down the list, so the actions are read as one column. */
.health-finding {
  display: grid;
  grid-template: 'found action' auto 'technical action' 1fr / minmax(0, 1fr) minmax(0, 1fr);
  gap: var(--space-2) var(--space-6);
  align-items: baseline;
  min-width: 0;
  padding-block: var(--space-4);

  & + & {
    padding-block-start: calc(var(--space-4) - var(--space-hair));
    border-top: 1px solid var(--color-rule);
  }
}

.health-found,
.health-action {
  display: grid;
  gap: var(--space-2);
  justify-items: start;
  align-content: start;
  min-width: 0;
}

.health-found {
  grid-area: found;
}

.health-action {
  grid-area: action;
}

.health-finding-state {
  display: flex;
  gap: var(--space-2);
  align-items: baseline;
  min-width: 0;
}

.health-finding-title {
  color: var(--color-text);
  font: var(--font-name);
  overflow-wrap: anywhere;
}

.health-detail,
.health-fix {
  min-width: 0;
  margin: 0;
  font: var(--font-detail);
  overflow-wrap: anywhere;
}

.health-detail {
  color: var(--color-text-muted);
}

.health-finding-technical {
  grid-area: technical;
}

@container workspace (width <= 696px) {
  .health-finding {
    grid-template: 'found' auto 'action' auto 'technical' auto / minmax(0, 1fr);
    row-gap: var(--space-3);
  }
}
</style>
