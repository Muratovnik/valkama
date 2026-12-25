<script setup lang="ts">
/**
 * The colour of each work item kind: a row per colour, its glyph and word in the colour
 * they have now, the system's colour field, and a way back to the default. A goal and a
 * stage share one row, as they share one colour.
 *
 * The field is the platform's own: it opens the system picker, takes the keyboard and
 * reports `#rrggbb`, which is all this needs. A colour that reads poorly is said beside
 * it and stays chosen, because whether to keep it is the owner's to decide. The reset
 * and hex value appear for a custom colour. Resetting focuses the row's field.
 */
import { storeToRefs } from 'pinia'
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import SettingsGroup from '@/pages/settings/components/SettingsGroup.vue'
import SettingsRow from '@/pages/settings/components/SettingsRow.vue'

import { kindGlyph } from '@/entities/work-item/utils/facets.ts'

import {
  DEFAULT_KIND_COLORS,
  KIND_COLOR_KINDS,
  kindColor,
  readsPoorly,
} from '@/shared/lib/kindColors.ts'
import type { KindColor } from '@/shared/lib/kindColors.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import { useUndoNotice } from '@/shared/lib/undoNotice.ts'
import { useSettingsStore } from '@/shared/stores/settingsStore.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

type Kind = KindColor

const { t } = useI18n()
const sayUndoable = useUndoNotice()
const { settings } = storeToRefs(useSettingsStore())
const id = useId()

const pickerId = (kind: Kind) => `${id}-${kind}`

const COLORS = Object.keys(KIND_COLOR_KINDS) as Kind[]

const rows = computed(() =>
  COLORS.map((kind) => {
    const color = kindColor(settings.value.kindColors, kind)
    const [sample] = KIND_COLOR_KINDS[kind]
    return {
      kind,
      sample,
      color,
      word: t(`settings.kindColors.name.${kind}`),
      glyph: kindGlyph(sample),
      chosen: color !== DEFAULT_KIND_COLORS[kind],
      hintId: readsPoorly(color) ? `${id}-${kind}-hint` : undefined,
    }
  }),
)
const anyChosen = computed(() => rows.value.some((row) => row.chosen))

function write(kind: Kind, color: string | null) {
  const next = { ...settings.value.kindColors }
  if (color === null) delete next[kind]
  else next[kind] = color
  settings.value.kindColors = next
}

/** A choice of the default is no choice: the row then follows the default as any other. */
function choose(kind: Kind, event: Event) {
  const { value } = event.target as HTMLInputElement
  write(kind, value === DEFAULT_KIND_COLORS[kind] ? null : value)
}

const focusField = (kind: Kind) =>
  placeFocus(document.querySelector<HTMLElement>(`#${CSS.escape(pickerId(kind))}`))

function reset(kind: Kind, name: string) {
  const chosen = kindColor(settings.value.kindColors, kind)
  write(kind, null)
  sayUndoable(t('settings.kindColors.wasReset', { kind: name }), () => write(kind, chosen))
  focusField(kind)
}

function resetAll() {
  const chosen = settings.value.kindColors
  settings.value.kindColors = {}
  sayUndoable(t('settings.kindColors.allReset'), () => {
    settings.value.kindColors = chosen
  })
  if (COLORS[0]) focusField(COLORS[0])
}
</script>

<template>
  <SettingsGroup :title="t('settings.kindColors.title')">
    <SettingsRow
      v-for="row in rows"
      :key="row.kind"
      :label="row.word"
    >
      <template #label>
        <span
          class="kind-color-name"
          :data-kind="row.sample"
        >
          <VIcon
            v-if="row.glyph"
            :name="row.glyph"
            :size="14"
            :stroke-width="2"
          />
          {{ row.word }}
        </span>
      </template>
      <div class="kind-color-field">
        <input
          :id="pickerId(row.kind)"
          v-tooltip.detail="t('settings.kindColors.kept')"
          class="kind-color-input"
          type="color"
          :value="row.color"
          :aria-label="t('settings.kindColors.pick', { kind: row.word })"
          :aria-describedby="row.hintId"
          @input="choose(row.kind, $event)"
        />
        <span
          v-if="row.chosen"
          class="kind-color-value"
          >{{ row.color }}</span
        >
        <VButton
          v-if="row.chosen"
          variant="ghost"
          size="compact"
          :aria-label="t('settings.kindColors.resetName', { kind: row.word })"
          @click="reset(row.kind, row.word)"
        >
          {{ t('settings.kindColors.reset') }}
        </VButton>
      </div>
      <small
        v-if="row.hintId"
        :id="row.hintId"
        class="kind-color-hint"
        >{{ t('settings.kindColors.poor') }}</small
      >
    </SettingsRow>
    <div
      v-if="anyChosen"
      class="kind-colors-foot"
    >
      <VButton
        size="compact"
        @click="resetAll"
      >
        {{ t('settings.kindColors.resetAll') }}
      </VButton>
    </div>
  </SettingsGroup>
</template>

<style scoped>
.kind-color-name {
  display: inline-flex;
  gap: var(--space-1);
  align-items: center;
  vertical-align: top;
  color: var(--color-kind-ink);
}

.kind-color-field {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-3);
  align-items: center;
  min-width: 0;
}

/* The face is the colour itself, on the fill every control stands on, as tall as the compact
   reset beside it: the floor every input is given would stand it 4px taller. */
.kind-color-input {
  flex: none;
  inline-size: var(--size-control-target);
  block-size: var(--size-control-height);
  min-block-size: 0;
  padding: var(--space-1);
  background: var(--color-control-surface);
  border-radius: var(--radius-control);
  cursor: pointer;

  &:hover {
    background: var(--color-surface-active);
  }

  &:focus-visible {
    outline: var(--size-focus-ring) solid var(--color-focus-ring);
    outline-offset: var(--space-half);
  }

  &::-webkit-color-swatch-wrapper {
    padding: 0;
  }

  &::-webkit-color-swatch {
    border: 0;
    border-radius: var(--radius-status);
  }

  /* The outline follows the forced palette while the swatch keeps its colour. */
  @media (forced-colors: active) {
    outline: 1px solid;
    forced-color-adjust: none;
  }
}

.kind-color-value {
  color: var(--color-text-muted);
  font: var(--font-detail);
  font-family: var(--font-family-mono);
}

.kind-color-hint {
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.kind-colors-foot {
  padding: var(--space-3) var(--space-4);
}
</style>
