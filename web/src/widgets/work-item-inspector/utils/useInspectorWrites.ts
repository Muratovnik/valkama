/**
 * The inspector's writes on one item, and what it says when one is refused.
 *
 * One place where every write lands, so a refusal is reported the same way
 * whichever section made it and the record is always re-read afterwards. A
 * guard refusal is an answer, not a crash: it names the guard that refused, in
 * the server's words, and the inspector offers the next action where it has
 * one. Overriding is offered only where the server accepts an override for
 * that exact refusal, and only runs after a second, explicit answer.
 *
 * The writes that close work or put it off, and those that change what it is part of, ask
 * first, in a window or in place, and are the card's closing writes' (`provideInspectorClosing`),
 * which this provides for the card.
 */
import { computed, ref, watch } from 'vue'
import type { Ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { provideInspectorClosing } from '@/widgets/work-item-inspector/utils/useInspectorClosing.ts'

import { sentNotes } from '@/entities/work-item/utils/reviewNotes.ts'
import type { ReviewNote } from '@/entities/work-item/utils/reviewNotes.ts'

import {
  attachWorkItemRef,
  claimWorkItem,
  planningRefusal,
  tickChecklistStep,
  transitionWorkItem,
  updateWorkItemFacts,
} from '@/shared/api/planningApi.ts'
import type { WorkItemChain } from '@/shared/api/planningChainApi.ts'
import { dropWaitCondition, startWorkItem } from '@/shared/api/planningClosingApi.ts'
import type { PlanningWorkflow, WorkItem } from '@/shared/api/planningModel.ts'
import { cancelWatch as cancelWaitingWatch } from '@/shared/api/watchApi.ts'
import { isWebAuthor } from '@/shared/api/webAuthor.ts'
import { useSessionNames } from '@/shared/lib/sessionNames.ts'
import { useStateName } from '@/shared/lib/useStateName.ts'

interface TransitionFields {
  expected_revision?: number
  reason?: string
  to_check?: string
}

/** `sent` is the notes on lines the reason carries, kept as drafts until the move is made. */
type TransitionChange = {
  state: string
  sent?: { of: string; rows: ReviewNote[] }
} & TransitionFields

/** A move between states, by the key the server takes and the name a reader knows. */
export interface StateMove extends TransitionFields {
  key: string
  name: string
}

/**
 * What the card's head changes in place: the state, by its key, the priority, the labels, or when
 * the work under an accepted goal starts, at once or on the person's word, or that put-off work
 * waits until its day alone, without the condition beside it.
 */
export type FactChange =
  | TransitionChange
  | { priority: string }
  | { labels: string[] }
  | { start: 'now' | 'word' }
  | { waitUntil: string }

/** A refused write as the card shows it: what was refused, why, and any override on offer. */
export interface RefusalNotice {
  /** The server's reason, verbatim. */
  reason: string
  title: string
  /** What overriding would do, asked before it is done; absent when no override exists. */
  force?: { label: string; question: string }
  guards?: readonly string[]
  /** The move that was refused, for a guard whose answer carries it on. */
  move?: StateMove
}

const OVERRIDABLE_TRANSITION_GUARDS = new Set([
  'transition',
  'checklist',
  'previous_holder',
  'summary',
  'person_spoke',
])

/** How a write is named if it is refused, and how it is carried through if overriding is allowed. */
interface WriteContext {
  title: string
  conflictTitle?: string
  /** An override the server accepts for exactly one refusal code. */
  force?: {
    label: string
    overrides: string
    question: string
    run: (refusal: string) => Promise<unknown>
  }
  move?: StateMove
}

function overridable(context: WriteContext | undefined, code: string, guards: string[]) {
  if (context?.force?.overrides !== code) return null
  if (!context.move) return context.force
  const allowed =
    guards.length > 0 && guards.every((guard) => OVERRIDABLE_TRANSITION_GUARDS.has(guard))
  return allowed ? context.force : null
}

export function useInspectorWrites(options: {
  busy: Ref<boolean>
  item: Ref<WorkItem | null>
  /** What the card read of the work under the item, which its dividing writes ask. */
  chain?: Readonly<Ref<WorkItemChain | null>>
  /** Re-read the record and tell the page it changed. */
  changed: () => Promise<void>
  /** The sentence for a failure that is not a refusal: a dropped connection, a timeout. */
  failureText: (error: unknown) => string
  load: () => Promise<void>
  reference: () => string
  /** The space's workflow, which names a state a move goes to. */
  workflow: () => PlanningWorkflow | null | undefined
  writable: () => boolean
}) {
  const { t } = useI18n()
  const { holderName } = useSessionNames()
  const nameOf = useStateName()
  const { busy } = options
  const closing = provideInspectorClosing(options)
  const error = ref('')
  const notice = ref<RefusalNotice | null>(null)
  /** The override the refusal on screen offers, held until it is confirmed or dismissed. */
  let forced: (() => Promise<unknown>) | null = null

  async function write(operation: () => Promise<unknown>, context?: WriteContext) {
    if (!options.writable() || busy.value) return
    busy.value = true
    error.value = ''
    notice.value = null
    forced = null
    try {
      await operation()
      await options.changed()
    } catch (error_) {
      const refusal = planningRefusal(error_)
      // `unavailable` is a status with no answer behind it, not a refusal to explain.
      if (refusal === null || refusal.code === 'unavailable') {
        error.value = options.failureText(error_)
        return
      }
      // Re-read either way: whatever refused the write — a holder who arrived
      // first, a revision someone else wrote — is then what the head shows.
      void options.load()
      const override = overridable(context, refusal.code, refusal.guards)
      notice.value = {
        title:
          refusal.code === 'revision_conflict'
            ? (context?.conflictTitle ?? t('workItem.refusal.conflict'))
            : (context?.title ?? t('workItem.refusal.generic')),
        reason: refusal.message,
        guards: refusal.guards,
        ...(context?.move ? { move: context.move } : {}),
        ...(override ? { force: { label: override.label, question: override.question } } : {}),
      }
      if (override) forced = () => override.run(refusal.message)
    } finally {
      busy.value = false
    }
  }

  function dismiss() {
    notice.value = null
    forced = null
  }

  function force() {
    const run = forced
    const title = notice.value?.title ?? t('workItem.refusal.generic')
    forced = null
    if (run) void write(run, { title })
  }

  function claim() {
    void write(() => claimWorkItem({ id: options.reference() }), {
      title: t('workItem.refusal.claim'),
    })
  }

  function release() {
    void write(() => claimWorkItem({ id: options.reference(), release: true }), {
      title: t('workItem.refusal.release'),
    })
  }

  /** Another holder's claim, taken with the override the server records as a takeover. */
  function takeOver(revision: number) {
    void write(
      () => claimWorkItem({ id: options.reference(), expected_revision: revision, force: true }),
      {
        title: t('workItem.refusal.takeover'),
      },
    )
  }

  function moveTo(change: TransitionChange) {
    const {
      state: stateKey,
      sent,
      expected_revision = options.item.value?.revision,
      ...fields
    } = change
    if (!stateKey || expected_revision === undefined) return
    const move = { id: options.reference(), state: stateKey, ...fields, expected_revision }
    const send = async (forcing?: { expected_refusal: string; force: true }) => {
      await transitionWorkItem({ ...move, ...forcing })
      if (sent) sentNotes(sent.of, sent.rows)
    }
    const target = options.workflow()?.states.find((entry) => entry.key === stateKey)
    const state = target ? nameOf(target) : stateKey
    void write(() => send(), {
      title: t('workItem.refusal.transition', { state }),
      move: { key: stateKey, name: state, ...fields },
      force: {
        label: t('workItem.refusal.force.transition'),
        overrides: 'workflow_guard',
        question: t('workItem.refusal.force.transitionQuestion', { state }),
        run: (expected_refusal) => send({ force: true, expected_refusal }),
      },
    })
  }

  function tick(itemId: string, done: boolean) {
    const item = options.item.value
    if (!item || item.reference !== options.reference()) return
    const mark = { id: item.reference, item_id: itemId, done, expected_revision: item.revision }
    const holder = item.checklist.find((entry) => entry.id === itemId)?.claimed_by
    const heldElsewhere = Boolean(holder) && !isWebAuthor(holder)
    void write(() => tickChecklistStep(mark), {
      title: t('workItem.refusal.tick'),
      ...(heldElsewhere && done
        ? {
            force: {
              label: t('workItem.refusal.force.tick'),
              overrides: 'invalid_request',
              question: t('workItem.refusal.force.tickQuestion', {
                holder: holderName(holder ?? ''),
              }),
              run: () => tickChecklistStep({ ...mark, force: true }),
            },
          }
        : {}),
    })
  }

  type FieldEdit = Exclude<
    FactChange,
    { state: string } | { start: string } | { waitUntil: string }
  >
  const receipt = ref<{ before: FieldEdit; id: string; revision: number } | null>(null)
  let place = 0
  watch(
    [options.reference, options.writable],
    () => {
      place++
      receipt.value = null
    },
    { flush: 'sync' },
  )
  /** The fact whose last change can still be taken back: a later write to the item ends that. */
  const undoable = computed(() => {
    const [saved, item] = [receipt.value, options.item.value]
    if (!saved || !item || !options.writable() || saved.id !== item.work_item_id) return null
    if (item.revision > saved.revision) return null
    return 'priority' in saved.before ? ('priority' as const) : ('labels' as const)
  })

  function changeFacts(change: FactChange) {
    if ('state' in change) {
      moveTo(change)
      return
    }
    const item = options.item.value
    if (!item || item.reference !== options.reference()) return
    if ('start' in change) {
      void write(() => startWorkItem(item.reference, change.start), {
        title: t('workItem.closeActions.onWord.refused'),
      })
      return
    }
    if ('waitUntil' in change) {
      void write(() => dropWaitCondition(item.reference, change.waitUntil), {
        title: t('outside.refused'),
      })
      return
    }
    if ('priority' in change && (!change.priority || change.priority === item.priority)) return
    const here = place
    const before: FieldEdit =
      'priority' in change ? { priority: item.priority } : { labels: [...item.labels] }
    void write(
      async () => {
        const after = await updateWorkItemFacts({
          id: item.work_item_id,
          expected_revision: item.revision,
          ...change,
        })
        if (here !== place || after.work_item_id !== item.work_item_id) return
        receipt.value = null
        // An automatic acceptance changes more than the labels. Adding a removed label
        // back to a triage task could also accept it under the space's current rule.
        if (after.revision !== item.revision + 1 || after.state?.key !== item.state?.key) return
        if ('labels' in before) {
          const removed = before.labels.some((label) => !after.labels.includes(label))
          const added = after.labels.some((label) => !before.labels.includes(label))
          if (!added && !removed) return
          if (removed && !after.acceptance && after.state?.category === 'triage') return
        }
        receipt.value = { id: after.work_item_id, revision: after.revision, before }
      },
      { title: t('priority' in change ? 'workItem.refusal.priority' : 'workItem.refusal.labels') },
    )
  }

  function undoFact() {
    const saved = receipt.value
    if (!saved || !undoable.value) return
    void write(
      async () => {
        try {
          await updateWorkItemFacts({
            id: saved.id,
            expected_revision: saved.revision,
            ...saved.before,
          })
        } catch (error_) {
          if (planningRefusal(error_)?.code === 'revision_conflict') receipt.value = null
          throw error_
        }
        receipt.value = null
      },
      { title: t('workItem.head.undoRefused'), conflictTitle: t('workItem.head.undoConflict') },
    )
  }

  /**
   * A pointer, not a copy. Valkama records that this item names the document;
   * the provider is not asked to store anything, which is why a read-only
   * knowledge source can still be attached to a work item.
   */
  function attachMemory(entry: { label: string; value: string }) {
    void write(
      () =>
        attachWorkItemRef({
          id: options.reference(),
          kind: 'memory',
          value: entry.value,
          label: entry.label,
        }),
      { title: t('workItem.refusal.attach') },
    )
  }

  /** The owner's cancel of a waiting watch, whoever set it; the re-read takes its row away. */
  function cancelWatch(watchId: string) {
    void write(() => cancelWaitingWatch({ id: options.reference(), watch_id: watchId }), {
      title: t('workItem.watches.refused'),
    })
  }

  return {
    attachMemory,
    cancelWatch,
    changeFacts,
    claim,
    closing,
    dismiss,
    error,
    force,
    notice,
    release,
    takeOver,
    tick,
    undoFact,
    undoable,
  }
}
