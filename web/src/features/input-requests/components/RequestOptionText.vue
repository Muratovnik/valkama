<script setup lang="ts">
/**
 * What a row of options says: its label, a quiet word on the recommended one, which shows
 * why when the asker said (`WhyWords`), as much of its description as
 * `optionDescriptions` leaves, and in an answered question whether it was the one chosen.
 *
 * A label is markdown as a description is: an agent writes `code` in both, and a label drawn
 * as plain text showed its backticks. It stays on its line, with no link in it in a form.
 *
 * In a form this stands inside the option's `<label>`, where nothing may be pressable: a
 * press would select the option as well as open what it landed on, and the words of a
 * button would join the option's name. So a reference here is the text it was, and the
 * same reference opens from the description's own press, outside the label. In an answered
 * question there is no radio to conflict with, and it opens where it stands (`live`). A link
 * written in a label is its words there for the same reason. The one press here is the why
 * of a recommendation, which only shows text: the control is named by the label alone
 * (`aria-labelledby`), so its words do not join the name.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { DescriptionView } from '@/features/input-requests/utils/optionDescriptions.ts'

import type { InputRequestOption } from '@/shared/api/inputRequestModel.ts'
import { provideReferenceLinks } from '@/shared/lib/referenceLinks.ts'
import { parseRichInline, plainText, unlinked } from '@/shared/lib/richText.ts'
import RichInlines from '@/shared/ui/RichInlines.vue'
import RichText from '@/shared/ui/RichText.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VIcon from '@/shared/ui/VIcon.vue'
import WhyWords from '@/shared/ui/WhyWords.vue'

const props = defineProps<{
  chosen: boolean
  descriptionId: string
  labelId: string
  live: boolean
  noteId: string
  open: boolean
  option: InputRequestOption
  view: DescriptionView
  /** A mark drawn in the control's place says it is chosen, so the word is left to a reader. */
  quietMark?: boolean
}>()
const { t } = useI18n()
provideReferenceLinks((reference, parent) => (props.live ? parent(reference) : null))
const description = computed(() => props.option.description)
const showsLine = computed(() => props.view === 'line')
const showsExcerpt = computed(() => props.view === 'excerpt' && !props.open)
const chosenMark = computed(() => props.live && props.chosen)

const label = computed(() => {
  const { label, recommended } = props.option
  const words = recommended
    ? label.replace(/\s+\((?:recommended|рекомендую|рекомендуется)\)\s*$/iu, '')
    : label
  const nodes = parseRichInline(words || label)
  return props.live ? nodes : unlinked(nodes)
})
</script>

<template>
  <span
    class="request-option-text"
    :class="{ 'is-passed': live && !chosen }"
  >
    <span
      class="request-option-head"
      :class="{ 'is-marked': chosenMark && !quietMark }"
    >
      <span
        :id="labelId"
        class="request-option-label"
        ><RichInlines :nodes="label"
      /></span>
      <WhyWords
        v-if="option.recommended"
        :id="noteId"
        class="request-option-note"
        :text="t('requests.recommended')"
        :why="option.why"
      />
      <template v-if="chosenMark"
        ><VIcon
          v-if="!quietMark"
          class="request-option-check"
          name="check"
          :size="16"
        /><span class="visually-hidden">{{ t('requests.chosen') }}</span></template
      >
    </span>
    <RichText
      v-if="description && showsLine"
      :id="descriptionId"
      class="request-option-description"
      :source="description"
      inline
    />
    <span
      v-else-if="description && showsExcerpt"
      v-tooltip.clipped="plainText(description)"
      class="request-option-excerpt one-line"
      >{{ plainText(description) }}</span
    >
  </span>
</template>

<style scoped>
.request-option-text {
  display: grid;
  min-width: 0;
}

.request-option-head {
  display: flex;
  flex-wrap: wrap;
  gap: 0 var(--space-2);
  align-items: baseline;
  min-width: 0;
}

/* The mark stands at the end of the answer's first line, whatever the answer's length: in the
   words' own row a long answer took the whole line and dropped the mark under itself. */
.request-option-head.is-marked {
  position: relative;
  padding-inline-end: calc(16px + var(--space-2));
}

.request-option-check {
  position: absolute;
  inset-block-start: calc((1lh - 16px) / 2);
  inset-inline-end: 0;
}

.request-option-label {
  min-width: 0;
  font: var(--font-reading);
  overflow-wrap: anywhere;
}

/* Answered, what was not chosen steps back from what was. */
.is-passed .request-option-label {
  color: var(--color-text-muted);
}

.request-option-note,
.request-option-description,
.request-option-excerpt {
  color: var(--color-text-muted);
  font: var(--font-detail);
}
</style>
