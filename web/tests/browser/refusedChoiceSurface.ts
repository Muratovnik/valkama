/**
 * The harness page for a choice that cannot be made now (`ChoiceSelect`): a control before
 * them, a bare choice that is disabled, whose value only its hint names, and a choice whose
 * list holds an option it refuses, whose hint says why; a line says what was chosen last.
 */
import { defineComponent, h, ref } from 'vue'

import ChoiceSelect from '@/shared/ui/ChoiceSelect.vue'
import TooltipHost from '@/shared/ui/TooltipHost.vue'

const OPTIONS = [
  { value: 'open', label: 'Open' },
  { value: 'review', label: 'Review', disabled: true, title: 'Needs a reviewer first' },
  { value: 'done', label: 'Done' },
]

export const RefusedChoiceSurface = defineComponent({
  setup() {
    const bare = ref('done')
    const state = ref('open')
    return () =>
      h('main', { class: 'refused-choice-surface', style: 'padding: 48px; width: 320px' }, [
        h('button', { type: 'button', class: 'refused-before' }, 'Before'),
        h(ChoiceSelect, {
          'label': 'Sort by',
          'bare': true,
          'disabled': true,
          'modelValue': bare.value,
          'options': OPTIONS,
          'data-choice': 'bare',
          'onUpdate:modelValue': (value: string) => {
            bare.value = value
          },
        }),
        h(ChoiceSelect, {
          'label': 'State',
          'modelValue': state.value,
          'options': OPTIONS,
          'data-choice': 'state',
          'onUpdate:modelValue': (value: string) => {
            state.value = value
          },
        }),
        h('p', { 'data-chosen': '' }, `${bare.value} ${state.value}`),
        h(TooltipHost),
      ])
  },
})
