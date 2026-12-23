import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { Ref } from 'vue'

import { reviewStep } from '@/entities/work-item/composables/reviewStep.ts'

import { planningTargetRoute } from '@/shared/api/planningTarget.ts'
import type { PlanningTarget } from '@/shared/api/planningTarget.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'

/**
 * The shell's ways to work from anywhere: the finder, and opening a task.
 *
 * `inPlace` is where the module on show opens a task's card itself, over its page, or null where
 * it does not; a task opened from the finder, the questions or a reference in any text goes
 * through it, so every way of opening one decides the same way.
 */
export function useGlobalWorkActions(
  writeRoute: (route: PlatformRoute) => void,
  cardQuestionAsked: Readonly<Ref<boolean | string>>,
  {
    inPlace,
    canFind,
  }: {
    canFind: () => boolean
    inPlace: (target: PlanningTarget) => PlatformRoute | null
  },
) {
  const finderOpen = ref(false)
  /** What the finder opens searching for; blank opens it on the search it last held. */
  const finderText = ref('')
  /** A place a surface over the module asks for, which that surface gives way to. */
  function openRoute(route: PlatformRoute, navigate = writeRoute) {
    navigate(route)
    finderOpen.value = false
  }

  /** A task's card: over the module on show where it opens one, else on the task's board. */
  const openTarget = (target: PlanningTarget & { step?: string }, navigate = writeRoute) => {
    const { step, ...card } = target
    reviewStep.value = step ? { target: card, id: step } : null
    openRoute(inPlace(card) ?? planningTargetRoute(card), navigate)
  }

  /** The finder, searching for text a surface hands it: the board filter's last row. */
  function findText(text: string) {
    finderText.value = text
    finderOpen.value = true
  }

  // A text handed over is for that one opening; Ctrl+K later opens on what was left there.
  watch(finderOpen, (open) => {
    if (!open) finderText.value = ''
  })

  // The card's question takes the keyboard, which a surface over the card would hold.
  watch(cardQuestionAsked, (asked) => {
    if (asked) finderOpen.value = false
  })

  function findShortcut(event: KeyboardEvent) {
    if (
      !canFind() ||
      event.defaultPrevented ||
      event.isComposing ||
      !(event.ctrlKey || event.metaKey) ||
      event.altKey ||
      event.shiftKey ||
      event.code !== 'KeyK'
    )
      return
    event.preventDefault()
    finderOpen.value = true
  }

  onMounted(() => window.addEventListener('keydown', findShortcut))
  onBeforeUnmount(() => window.removeEventListener('keydown', findShortcut))
  return {
    finderOpen,
    finderText,
    findText,
    openRoute,
    openTarget,
  }
}
