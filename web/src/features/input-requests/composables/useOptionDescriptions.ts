import { computed, useId } from 'vue'
import type { Ref } from 'vue'

import { useFolds } from '@/features/input-requests/composables/useFolds.ts'
import { canExpand, descriptionViews } from '@/features/input-requests/utils/optionDescriptions.ts'

import type { InputAnswers, InputRequestOption } from '@/shared/api/inputRequestModel.ts'

export function useOptionDescriptions(
  options: Readonly<Ref<readonly InputRequestOption[]>>,
  answer: () => InputAnswers[string] | undefined,
) {
  const id = useId()
  const views = computed(() => descriptionViews(options.value))
  const viewOf = (option: string) => views.value.get(option) ?? 'none'
  const { isOpen, toggle } = useFolds()
  const chosen = computed(() => {
    const value = answer()
    if (Array.isArray(value)) return new Set(value)
    return new Set(value === undefined ? [] : [String(value)])
  })
  const isChosen = (option: string) => chosen.value.has(option)
  const folded = computed(() => {
    const entries = new Map<string, { description: string; id: string; label: string }>()
    for (const { id: option, label, description } of options.value) {
      if (description && isChosen(option) && !isOpen(option) && canExpand(viewOf(option))) {
        entries.set(option, { id: `${id}-details-${option}`, label, description })
      }
    }
    return entries
  })
  const chosenFolded = computed(() => [...folded.value.values()])
  const detailsOf = (option: string) => folded.value.get(option)?.id
  return { viewOf, isOpen, toggle, isChosen, chosenFolded, detailsOf }
}
