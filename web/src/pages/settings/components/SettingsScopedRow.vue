<script setup lang="ts" generic="Value extends string | number | boolean">
/**
 * A setting that holds a shared value and, in a space, that space's own one: what it is on
 * the left, its choice on the right, as `SettingsRow`.
 *
 * In either scope the row draws its choice, standing on the value in force: changing it in a
 * space makes the value the space's own. A row that inherits says nothing about it, since most
 * do and a line over the rows says so once (`SettingsScopeNote`); a row with a value of its own
 * carries a quiet «own» at its name and, beside the choice, the way back, which says the shared
 * value it returns to. Behind a switch of its own on every row, fifteen rows repeated «Own
 * value» and hid the choice a reader came for.
 *
 * The row keeps no value of its own. What it shows is what the host says (`own`,
 * `inherited`), and a change goes back to it as `update:own`, null to inherit; so a write that does not hold takes the value back by the host putting the
 * confirmed one back, and the reason stands under the row (`failure`). Nothing here is
 * disabled while a write is out, because a disabled control drops the keyboard's focus.
 *
 * The default slot draws the choice — a `SegmentedControl`, a `ToggleSwitch` or a number
 * field — from `value`, hands a new one to `update`, and binds `names` on it, so that the
 * row's name labels the choice and its hint describes it.
 * When a preset comparison is present, `data-preset-difference` marks its visible value.
 */
import { computed, nextTick, useId, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import SettingsRow from '@/pages/settings/components/SettingsRow.vue'

import type { FailureWords } from '@/shared/lib/failureWords.ts'
import { focusOnNothing } from '@/shared/lib/focusRight.ts'
import { moveFocus } from '@/shared/lib/moveFocus.ts'
import VButton from '@/shared/ui/VButton.vue'

const props = withDefaults(
  defineProps<{
    label: string
    /** The value this scope holds itself; null while a space inherits the shared one. */
    own: Value | null
    scope: 'global' | 'space'
    /** The closest preset's value, only on a row that differs from it. */
    comparison?: string
    /** Why the last change did not hold; it stands under the choice. */
    failure?: FailureWords
    /** What the way back returns, where a row holds more than its choice; else the shared value. */
    givesBack?: string
    /** One sentence on what happens at the value in force now, where the row's words leave it open. */
    hint?: string
    /** The shared value; only in a space's scope. */
    inherited?: Value
    /** The row refines the one before it (`SettingsRow`). */
    setIn?: boolean
    /** The choice takes the column's whole width, as one with a field of text does. */
    wide?: boolean
    /** The words for a value, as the inherited one is said. */
    wordsOf?: (value: Value) => string
  }>(),
  {
    comparison: '',
    hint: '',
    inherited: undefined,
    failure: '',
    givesBack: '',
    setIn: false,
    wide: false,
    wordsOf: String,
  },
)

/** A new own value, or null to inherit the shared one again. */
const emit = defineEmits<{ 'update:own': [own: Value | null] }>()

defineSlots<{
  default: (scope: {
    names: { 'aria-describedby': string | undefined; 'aria-labelledby': string }
    value: Value | null
    update: (value: Value) => void
  }) => unknown
}>()

const { t } = useI18n()
const labelId = useId()
const hintId = useId()
const comparisonId = useId()

const owned = computed(() => props.scope === 'space' && props.own !== null)
const value = computed(() => props.own ?? props.inherited ?? null)
/** The shared value in words, on a row that has one to go back to. */
const sharedWords = computed(() => {
  return !owned.value || props.inherited === undefined
    ? ''
    : props.givesBack || props.wordsOf(props.inherited)
})
/** Something stands under the choice, so the name keeps to the choice's own line. */
const stacked = computed(() => props.wide || props.comparison !== '')
const names = computed(() => ({
  'aria-labelledby': labelId,
  'aria-describedby':
    [props.hint ? hintId : '', props.comparison ? comparisonId : ''].filter(Boolean).join(' ') ||
    undefined,
}))

function update(next: Value) {
  emit('update:own', next)
}

const choice = useTemplateRef<HTMLElement>('choice')
/** The press leaves with the value it gave back: the row's choice takes the focus on. */
async function giveBack() {
  emit('update:own', null)
  await nextTick()
  const control = choice.value?.querySelector<HTMLElement>(
    '[role="radio"][tabindex="0"], [role="switch"], input',
  )
  if (control && focusOnNothing()) moveFocus(control)
}
</script>

<template>
  <SettingsRow
    :label="label"
    :hint="hint"
    :hint-id="hintId"
    :label-id="labelId"
    :failure="failure"
    :set-in="setIn"
    :stack="stacked"
  >
    <!-- A space, not a margin, between the two: the name is also what labels the choice. -->
    <template #label
      >{{ label }}
      <small
        v-if="owned"
        class="settings-scoped-mark"
        data-part="own-mark"
        >{{ t('settings.scoped.ownMark') }}</small
      ></template
    >
    <!-- At its own width from the start of the column, as a switch beside it is: a choice
         stretched over the column drew a track far wider than its segments. -->
    <div class="settings-scoped-line">
      <div
        ref="choice"
        class="settings-scoped-choice"
        :class="{ wide }"
      >
        <slot
          :value="value"
          :update="update"
          :names="names"
        />
      </div>
      <VButton
        v-if="sharedWords"
        class="settings-scoped-shared"
        size="compact"
        variant="text"
        :aria-label="t('settings.scoped.giveBackName', { label, value: sharedWords })"
        flush
        @click="giveBack"
        >{{ t('settings.scoped.giveBack', { value: sharedWords }) }}</VButton
      >
    </div>
    <small
      v-if="comparison"
      :id="comparisonId"
      class="settings-scoped-comparison"
      data-preset-difference
      >{{ comparison }}</small
    >
  </SettingsRow>
</template>

<style scoped>
.settings-scoped-comparison {
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.settings-scoped-mark {
  color: var(--color-text-muted);
  font: var(--font-detail);
}

/* The way back stands beside the choice it takes back, and under it where there is no room. */
.settings-scoped-line {
  display: flex;
  flex-wrap: wrap;
  gap: 0 var(--space-4);
  align-items: center;
  min-width: 0;
}

.settings-scoped-choice {
  display: grid;
  justify-items: start;
  min-width: 0;

  &.wide {
    flex-basis: 100%;
  }
}

.settings-scoped-shared {
  min-width: 0;
  max-width: 100%;
}
</style>
