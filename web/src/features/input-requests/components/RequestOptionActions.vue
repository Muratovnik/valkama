<script setup lang="ts">
/**
 * What choosing an option does: one line per Valkama write it carries, said from the action
 * the server checked and stored (`optionActionText.ts`), so the line is the write the answer
 * makes and not the agent's words about it. Under the chosen option of an answered question
 * each line says how its write ended, and a write not made says why, in the server's words.
 *
 * Contract hooks: each line is `data-option-action`, and one with a result carries it in
 * `data-outcome` (`carried_out`, `inapplicable`, `refused`), with its words in
 * `data-option-ended`.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { OptionAction, OptionActionResult } from '@/shared/api/optionActionModel.ts'
import { useComposedText } from '@/shared/lib/useComposedText.ts'

const props = defineProps<{
  actions: readonly OptionAction[]
  /** How each action ended, in their order; only under the chosen option of an answer. */
  results?: readonly OptionActionResult[]
}>()
const { t } = useI18n()
const composed = useComposedText()
/** How a write ended, with why it was not made in the server's words. */
function endedWords(result: OptionActionResult) {
  const word = t(`requests.optionActions.${result.outcome}`)
  return result.why ? t('requests.optionActions.because', { outcome: word, why: result.why }) : word
}
/** Each action's line, with how it ended where the answer says. */
const rows = computed(() =>
  props.actions.map((action, index) => {
    const result = props.results?.[index]
    return {
      line: composed.action(action.line),
      outcome: result?.outcome,
      ended: result ? endedWords(result) : '',
    }
  }),
)
</script>

<template>
  <div class="option-actions">
    <p class="option-actions-label">
      {{ t('requests.optionActions.label') }}
    </p>
    <!-- A list drawn with no marks loses its role in some browsers, so the role stays said. -->
    <!-- eslint-disable-next-line vuejs-accessibility/no-redundant-roles -->
    <ul
      class="option-actions-list"
      role="list"
    >
      <li
        v-for="(row, index) in rows"
        :key="index"
        class="option-action"
        :data-outcome="row.outcome"
        data-option-action
      >
        <span class="option-action-line">{{ row.line }}</span>
        <span
          v-if="row.ended"
          class="option-action-outcome"
          data-option-ended
        >
          {{ row.ended }}
        </span>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.option-actions {
  display: grid;
  gap: var(--space-half);
  min-width: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.option-actions-label {
  margin: 0;
  font: var(--font-field-label);
}

.option-actions-list {
  display: grid;
  gap: var(--space-half);
  min-width: 0;
  padding: 0;
  margin: 0;
  list-style: none;
}

.option-action {
  min-width: 0;
  overflow-wrap: anywhere;
}

/* Under its line, so the line reads the same before the answer and after it. */
.option-action-outcome {
  display: block;
  color: var(--color-text);
}
</style>
