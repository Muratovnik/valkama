/**
 * Linking two tasks by pointing: the menu says how one is linked, and the next card or goal
 * chosen on the field is the other end.
 *
 * While it asks, a press on a card chooses it instead of opening it, the keys walk the field as
 * they always do and Enter chooses, and Escape leaves. An end that cannot be chosen — the task
 * itself, one linked this way already, one in another space — is dimmed, and choosing it says
 * why. The write is the card's own (`linkWorkItems`). A refusal keeps the question open, so
 * another end can be tried; a link made says so in the shell's corner, where Undo takes it back.
 */
import { computed, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { isSymmetricLink } from '@/entities/work-item/utils/linkDirection.ts'
import { writeFailure } from '@/entities/work-item/utils/writeFailure.ts'

import { linkWorkItems } from '@/shared/api/planningApi.ts'
import type { PlanningEdge } from '@/shared/api/planningModel.ts'
import { failureSentence } from '@/shared/lib/failureWords.ts'
import { useNotice } from '@/shared/lib/notice.ts'
import { useUndoNotice } from '@/shared/lib/undoNotice.ts'

/** How a menu links a task. A duplicate is not among them: the card closes or merges one. */
export const LINK_VERBS = [
  { key: 'blocks', kind: 'blocks', direction: 'outgoing' },
  { key: 'blocked', kind: 'blocks', direction: 'incoming' },
  { key: 'found', kind: 'discovered-from', direction: 'outgoing' },
  { key: 'relates', kind: 'relates-to', direction: 'outgoing' },
] as const
export type LinkVerb = (typeof LINK_VERBS)[number]

interface End {
  id: string
  reference: string
}

export type LinkAsk = LinkVerb & { source: End }

/** Why an item cannot be the other end; null where it can. */
type Refusal = 'elsewhere' | 'self' | 'taken'

interface PickInput {
  edges: () => readonly Pick<PlanningEdge, 'from' | 'kind' | 'to'>[]
  /** Whether an item stands in this space. */
  here: (id: string) => boolean
}

const WHY = { elsewhere: 'graph.linkElsewhere', self: 'graph.linkSelf', taken: 'graph.linkTaken' }

export function useGraphLinkPick({ edges, here }: PickInput) {
  const { t } = useI18n()
  const say = useNotice()
  const sayUndoable = useUndoNotice()
  const ask = shallowRef<LinkAsk | null>(null)
  const busy = shallowRef(false)

  const taken = computed(() => {
    const current = ask.value
    if (!current) return new Set<string>()
    const { direction, kind, source } = current
    const linked = edges().filter((edge) => edge.kind === kind)
    const outgoing = linked.filter((edge) => edge.from === source.id).map((edge) => edge.to)
    const incoming = linked.filter((edge) => edge.to === source.id).map((edge) => edge.from)
    if (isSymmetricLink(kind)) return new Set([...outgoing, ...incoming])
    return new Set(direction === 'outgoing' ? outgoing : incoming)
  })
  function refusalOf(id: string): Refusal | null {
    if (id === ask.value?.source.id) return 'self'
    if (!here(id)) return 'elsewhere'
    return taken.value.has(id) ? 'taken' : null
  }

  async function undo(from: End, to: End, kind: LinkVerb['kind']) {
    try {
      await linkWorkItems({ id: from.id, other: to.id, kind, remove: true })
      say(t('graph.linkUndone', { from: from.reference, to: to.reference }), 'done')
    } catch (error) {
      say(t('graph.linkUndoFailed', { reason: failureSentence(writeFailure(error, t)) }), 'refused')
    }
  }

  async function choose(other: End) {
    const current = ask.value
    if (!current || busy.value) return
    const refusal = refusalOf(other.id)
    if (refusal) {
      say(t(WHY[refusal], { reference: other.reference }), 'refused')
      return
    }
    const [from, to] =
      current.direction === 'incoming' ? [other, current.source] : [current.source, other]
    busy.value = true
    try {
      await linkWorkItems({ id: from.id, other: to.id, kind: current.kind })
      if (ask.value === current) ask.value = null
      const names = { from: from.reference, to: to.reference }
      sayUndoable(t(`graph.linked.${current.kind}`, names), () => void undo(from, to, current.kind))
    } catch (error) {
      say(t('graph.linkFailed', { reason: failureSentence(writeFailure(error, t)) }), 'refused')
    } finally {
      busy.value = false
    }
  }

  return {
    ask: computed(() => ask.value),
    choose,
    leave: () => (ask.value = null),
    /** Whether the field dims this item: it asks, and this one cannot be chosen. */
    refuses: (id: string) => ask.value !== null && refusalOf(id) !== null,
    start: (source: End, verb: LinkVerb) => (ask.value = { ...verb, source }),
  }
}
