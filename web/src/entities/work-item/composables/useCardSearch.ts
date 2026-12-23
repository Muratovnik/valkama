import { computed, onScopeDispose, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { useDebounceFn } from '@vueuse/core'

import { searchGlobalPlanningWorkItems } from '@/shared/api/planningGlobalSearchApi.ts'
import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import { overLimit, TEXT_LIMITS } from '@/shared/lib/textLimit.ts'
import type { ChoiceOption } from '@/shared/ui/choiceControls.ts'

/** How long typing rests before the words are searched. */
const PAUSE = 200

/** Where the cards are found: the space they stand in, and the card that waits, which is left out. */
export interface CardSearchScope {
  /** The work item id of the card that would wait on the one found. */
  own: string
  space: PlanningSpaceRef | undefined
  /**
   * Any writable card, closed ones too, in every space when `space` is not given: a card a commit is
   * attached to, rather than one work waits on.
   */
  anyCard?: boolean
}

/**
 * The cards work can be put off until the close of: the open ones of its own space, found by
 * what is typed, and never the card itself, which putting off cannot wait on. The server refuses
 * the rest it cannot wait on, an ancestor among them, and says so where the write was made.
 *
 * An attach (`anyCard`) can choose closed cards and, without a space, every space in the
 * writable store. The POST names a card only by reference, which another store can repeat.
 *
 * Nothing is offered before something is typed: a space's open work runs to hundreds of cards.
 * The card chosen stays among the options while other words are searched, so the field keeps
 * naming it.
 */
export function useCardSearch(scope: () => CardSearchScope) {
  const { t } = useI18n()
  const query = shallowRef('')
  const found = shallowRef<ChoiceOption[]>([])
  const kept = shallowRef<ChoiceOption | null>(null)
  /** More words than the server searches by ask nothing, and the list says why. */
  const long = computed(() => overLimit(query.value, TEXT_LIMITS.query))
  /** The words typed have no answer yet: from the keystroke, the pause in typing included. */
  const unanswered = shallowRef(false)
  /** The last search ended without an answer, so nothing found says nothing of the cards. */
  const failed = shallowRef(false)
  const delayed = useDebounceFn(run, PAUSE)
  let controller: AbortController | null = null

  function stop() {
    delayed.cancel()
    controller?.abort()
    controller = null
  }
  onScopeDispose(stop)

  async function run(words: string) {
    const current = new AbortController()
    controller = current
    const { anyCard = false, own, space } = scope()
    try {
      const result = await searchGlobalPlanningWorkItems(words, current.signal)
      if (controller !== current) return
      found.value = result.items
        .filter(({ target: other, item }) => {
          if (anyCard && !other.writable) return false
          const inSpace = space
            ? other.space_ref.data_scope_id === space.data_scope_id &&
              other.space_ref.space_key === space.space_key
            : anyCard
          return inSpace && (anyCard || (item.open && item.work_item_id !== own))
        })
        .map(({ item }) => ({ value: item.reference, label: `${item.reference} ${item.title}` }))
    } catch {
      if (controller !== current) return
      found.value = []
      failed.value = true
    } finally {
      if (controller === current) unanswered.value = false
    }
  }

  /** Searches what is typed once typing rests; nothing typed offers nothing. */
  function search(words: string) {
    stop()
    query.value = words.trim()
    failed.value = false
    unanswered.value = query.value !== '' && !long.value
    if (!unanswered.value) {
      found.value = []
      return
    }
    void delayed(query.value)
  }

  const options = computed(() =>
    kept.value && !found.value.some((option) => option.value === kept.value?.value)
      ? [kept.value, ...found.value]
      : found.value,
  )
  /** Remembers the card chosen, so the field keeps its words whatever is searched next. */
  function choose(reference: string) {
    kept.value = options.value.find((option) => option.value === reference) ?? null
  }
  const emptyLabel = computed(() => {
    if (!query.value) return t('requests.kinds.cardHint')
    if (long.value) return t('editor.tooLong', { limit: TEXT_LIMITS.query })
    if (failed.value) return t('finder.failures.request_failed')
    return t(scope().anyCard ? 'requests.kinds.noCardsAny' : 'requests.kinds.noCards')
  })
  const waiting = computed(() => (unanswered.value ? t('platform.states.loading') : ''))
  return { choose, emptyLabel, options, search, waiting }
}
