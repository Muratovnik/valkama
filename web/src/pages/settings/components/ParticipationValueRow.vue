<script setup lang="ts">
/**
 * One value of the participation setting as a scoped row: a point drawn as «Agent | Human»,
 * a switch as a switch, a number as a field saved when it is left or Enter is pressed.
 *
 * A switch's hint says what happens at the value shown now, so it changes with the value; what the
 * two deciders mean is said once, over the points. A number has its unit beside it. The row
 * keeps nothing of the value but what is being typed into a number: the value is the host's,
 * and a change goes back to it, null to inherit again.
 *
 * Each row carries `data-participation-row` with its key, the hook a check selects a row by.
 */
import { computed, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import SettingsScopedRow from '@/pages/settings/components/SettingsScopedRow.vue'

import {
  PARTICIPATION_NUMBERS,
  PARTICIPATION_POINTS,
  PARTICIPATION_SWITCHES,
} from '@/shared/api/participationApi.ts'
import type {
  Decider,
  ParticipationNumber,
  ParticipationPoint,
  ParticipationSwitch,
  ParticipationValue,
} from '@/shared/api/participationApi.ts'
import { enterCommits } from '@/shared/lib/enterCommits.ts'
import type { FailureWords } from '@/shared/lib/failureWords.ts'
import SegmentedControl from '@/shared/ui/SegmentedControl.vue'
import ToggleSwitch from '@/shared/ui/ToggleSwitch.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'

type Value = string | number

const props = defineProps<{
  failure: FailureWords
  row: ParticipationValue
  scope: 'global' | 'space'
  /** What the nearest set, by its name, gives a row that differs from it. */
  expected?: { set: string; value: string }
  /** The row refines the one before it (`SettingsRow`). */
  setIn?: boolean
}>()

/** A new value of the scope's own, or null to inherit again. */
const emit = defineEmits<{ edit: [value: Value | null] }>()

const { t, te } = useI18n()

const point = computed(() =>
  (PARTICIPATION_POINTS as readonly string[]).includes(props.row.key)
    ? (props.row.key as ParticipationPoint)
    : null,
)
const toggle = computed(() =>
  (PARTICIPATION_SWITCHES as readonly string[]).includes(props.row.key)
    ? (props.row.key as ParticipationSwitch)
    : null,
)
const number = computed(() =>
  point.value === null && toggle.value === null ? (props.row.key as ParticipationNumber) : null,
)

const label = computed(() => {
  if (point.value !== null) return t(`settings.participation.points.${point.value}`)
  if (toggle.value !== null) return t(`settings.participation.switches.${toggle.value}.label`)
  return t(`settings.participation.numbers.${number.value}.label`)
})
const hint = computed(() => {
  if (toggle.value !== null)
    return t(`settings.participation.switches.${toggle.value}.${props.row.value}`)
  const key = `settings.participation.numbers.${number.value}.hint`
  return te(key) ? t(key) : ''
})

const deciders = computed(() =>
  (['agent', 'human'] as const).map((value) => ({
    value,
    label: t(`settings.participation.deciders.${value}`),
  })),
)

function wordsOf(value: Value): string {
  if (point.value !== null) return t(`settings.participation.deciders.${value}`)
  if (toggle.value !== null) return t(`settings.participation.${value}`)
  const count = Number(value)
  return t(`settings.participation.numbers.${number.value}.words`, { count }, count)
}

const differs = computed(() =>
  props.expected === undefined
    ? ''
    : t('settings.participation.set.expected', {
        name: props.expected.set,
        value: wordsOf(props.expected.value),
      }),
)

/** In the shared scope the value is always its own; in a space only while it is owned. */
const own = computed(() =>
  props.scope === 'global' || props.row.own ? (props.row.value as Value) : null,
)
const inherited = computed(() =>
  props.scope === 'space' ? (props.row.inherited as Value) : undefined,
)
const bounds = computed(() => (number.value === null ? null : PARTICIPATION_NUMBERS[number.value]))

function deciderOf(value: Value | null): Decider | null {
  return value === 'agent' || value === 'human' ? value : null
}

function isOn(value: Value | null): boolean {
  return value === 'on'
}

function switchValue(on: boolean): Value {
  return on ? 'on' : 'off'
}

/** What is typed into a number until it is left; null shows the value. */
const draft = ref<string | null>(null)
const unitId = useId()
/** The unit goes with the number in the field, typed or saved. */
const unit = computed(() => {
  if (number.value === null) return ''
  const typed = Number(draft.value ?? props.row.value)
  const count = Number.isInteger(typed) ? typed : 0
  return t(`settings.participation.numbers.${number.value}.unit`, count)
})
const described = (hint: string | undefined) => (hint ? `${unitId} ${hint}` : unitId)
const invalidNumber = ref(false)
const numberFailure = computed((): FailureWords => {
  if (!invalidNumber.value || bounds.value === null) return props.failure
  const { least, most } = bounds.value
  return t('settings.participation.invalidNumber', { least, most })
})

/** Keep an invalid entry visible with its bounds so the reader can correct it. */
function commit(value: Value | null, update: (value: Value) => void) {
  const typed = draft.value
  if (typed === null || bounds.value === null) return
  const count = Number(typed)
  invalidNumber.value =
    typed.trim() === '' ||
    !Number.isInteger(count) ||
    count < bounds.value.least ||
    count > bounds.value.most
  if (invalidNumber.value) return
  draft.value = null
  if (count !== value) update(count)
}

function press(event: KeyboardEvent, value: Value | null, update: (value: Value) => void) {
  if (enterCommits(event)) commit(value, update)
}
</script>

<template>
  <SettingsScopedRow
    :data-participation-row="row.key"
    :label="label"
    :hint="hint"
    :scope="scope"
    :own="own"
    :inherited="inherited"
    :failure="numberFailure"
    :set-in="setIn"
    :words-of="wordsOf"
    :comparison="differs"
    @update:own="(value) => emit('edit', value)"
  >
    <template #default="{ names, value, update }">
      <SegmentedControl
        v-if="point !== null"
        :aria-describedby="names['aria-describedby']"
        :aria-labelledby="names['aria-labelledby']"
        :label="label"
        :model-value="deciderOf(value)"
        :options="deciders"
        wrap
        @update:model-value="update"
      />
      <ToggleSwitch
        v-else-if="toggle !== null"
        :aria-describedby="names['aria-describedby']"
        :aria-labelledby="names['aria-labelledby']"
        :label="label"
        :model-value="isOn(value)"
        :on-label="t('settings.participation.on')"
        :off-label="t('settings.participation.off')"
        @update:model-value="(on) => update(switchValue(on))"
      />
      <div
        v-else
        class="participation-number"
      >
        <VTextInput
          class="participation-number-field"
          type="number"
          inputmode="numeric"
          :label="label"
          :describedby="described(names['aria-describedby'])"
          :invalid="invalidNumber"
          :min="String(bounds?.least)"
          :max="String(bounds?.most)"
          :model-value="draft ?? String(value)"
          hide-label
          @update:model-value="(typed) => (draft = typed)"
          @focusout="commit(value, update)"
          @keydown="press($event, value, update)"
        />
        <span
          :id="unitId"
          class="participation-unit"
          data-part="unit"
          >{{ unit }}</span
        >
      </div>
    </template>
  </SettingsScopedRow>
</template>

<style scoped>
.participation-number {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  min-width: 0;
}

.participation-number-field {
  width: 6rem;
}

.participation-unit {
  color: var(--color-text-muted);
  font: var(--font-detail);
}
</style>
