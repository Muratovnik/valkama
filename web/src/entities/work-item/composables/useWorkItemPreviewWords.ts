/**
 * What the hover card of a work item says, in one place for the eye and the ear.
 *
 * The card draws the registry's marks for the `preview` surface and a line of
 * when; a screen reader does not see the card, and hears the same facts as
 * sentences through the reference's description instead. Both read them here, so
 * the two cannot say different things about one item.
 */
import { useI18n } from 'vue-i18n'

import { useMarkWords } from '@/entities/work-item/composables/useMarkWords.ts'
import { useWaitWords } from '@/entities/work-item/composables/useWaitWords.ts'
import type { PreviewRead } from '@/entities/work-item/composables/useWorkItemPreviewReads.ts'
import { surfaceMarks } from '@/entities/work-item/utils/facets.ts'
import type { FacetId, FacetMark } from '@/entities/work-item/utils/facets.ts'
import { movedAt } from '@/entities/work-item/utils/movedAt.ts'
import { blockerApart } from '@/entities/work-item/utils/taskWork.ts'

import type { WorkItemBrief } from '@/shared/api/planningModel.ts'
import type { PlanningTarget } from '@/shared/api/planningTarget.ts'
import { useMoment } from '@/shared/lib/useMoment.ts'

/** Why the card has no item to show: what a read answered instead of a record. */
type PreviewFailure = Exclude<PreviewRead['status'], 'ready'>

/** What a hover card is given: the reference it hangs from and what was read for it. */
export interface WorkItemPreviewSubject {
  /** The brief record (`validateWorkItemBrief`); null while it is read, or once the read was refused. */
  item: WorkItemBrief | null
  reference: string
  /** Why there is no item; absent while it is still being read. */
  failure?: PreviewFailure | null
  /**
   * When the read the card waits on began (`Date.now()`): the card opens a moment after
   * it, and the delay before the wait is said is the read's, not the card's.
   */
  since?: number | null
  /** The space's name, for an item from a space other than the open one. */
  space?: string | null
  target?: PlanningTarget
  /** The reference of an open item this one waits on, where the caller knows it. */
  waitingOn?: string | null
}

/** Beside the reference stands where the item is now, and no other mark. */
const HEAD: readonly FacetId[] = ['state']
/** What it is: a kind and a priority that are news, and what it waits on. */
const ABOUT: readonly FacetId[] = ['kind', 'priority', 'readiness']
/** Who holds it and how far its steps are. */
const FACTS: readonly FacetId[] = ['holder', 'steps']

const staleClaim = (item: WorkItemBrief) => item.claim_state === 'stale' && item.open

const factMarks = (item: WorkItemBrief) => surfaceMarks('preview', item, {}, FACTS)

export function useWorkItemPreviewWords() {
  const { t } = useI18n()
  const moment = useMoment()
  const words = useMarkWords()
  const waitWords = useWaitWords()

  const marksOf =
    (facets: readonly FacetId[]) => (subject: WorkItemPreviewSubject, item: WorkItemBrief) =>
      surfaceMarks(
        'preview',
        item,
        { waitingOn: blockerApart(item, subject.waitingOn ?? null), waits: waitWords(item) },
        facets,
      )
  const headMarks = marksOf(HEAD)
  const aboutMarks = marksOf(ABOUT)

  /**
   * When something last happened on the item, or it closed: a finished item's date is its close.
   */
  function when(item: WorkItemBrief): { closed: boolean; iso: string; text: string } {
    const closed = !item.open && Boolean(item.closed_at)
    const iso = (closed ? item.closed_at : null) ?? movedAt(item)
    return { closed, iso, text: moment(iso) }
  }

  /** The one line a card without an item prints. */
  function note(subject: WorkItemPreviewSubject): string {
    if (subject.failure === 'missing')
      return t('textLinks.notFound', { reference: subject.reference })
    if (subject.failure === 'unavailable') return t('workItem.preview.unavailable')
    if (subject.failure === 'failed') return t('workItem.preview.failed')
    return t('platform.states.loading')
  }

  const said = (mark: FacetMark) => words.say(mark.text)

  /** The card as sentences, for the reference's description while the card is open. */
  function describe(subject: WorkItemPreviewSubject): string {
    const { item } = subject
    if (!item) return note(subject)
    const holder = factMarks(item).find((mark) => mark.facet === 'holder')
    const steps = factMarks(item).find((mark) => mark.facet === 'steps')
    const date = when(item)
    const sentences = [
      ...headMarks(subject, item).map((mark) => said(mark)),
      item.title,
      ...aboutMarks(subject, item).map((mark) => said(mark)),
      holder && (item.open ? t('workItem.preview.held', { holder: said(holder) }) : said(holder)),
      staleClaim(item) && t('workItem.lease.mark'),
      steps && t('workItem.preview.steps', stepCount(item)),
      subject.space && t('workItem.preview.space', { space: subject.space }),
      t(date.closed ? 'workItem.preview.closed' : 'workItem.preview.updated', { date: date.text }),
    ]
    return sentences
      .filter((sentence): sentence is string => typeof sentence === 'string' && sentence !== '')
      .map((sentence) => sentence.replace(/[.…]$/u, ''))
      .join('. ')
      .concat('.')
  }

  return { aboutMarks, describe, factMarks, headMarks, note, staleClaim, when, words }
}

function stepCount(item: WorkItemBrief) {
  return {
    done: item.checklist.filter((step) => step.done).length,
    total: item.checklist.length,
  }
}
