import { ref, watch } from 'vue'
import type { Ref } from 'vue'

import {
  fetchExecutionCapabilities,
  fetchExecutionHistory,
  launchWorkItem,
  stopLaunch,
} from '@/shared/api/executionApi.ts'
import { isLiveAttempt } from '@/shared/api/executionModel.ts'
import type { Execution, ExecutionCapabilities } from '@/shared/api/executionModel.ts'
import { useDialogWrite } from '@/shared/lib/useDialogWrite.ts'
import type { LaunchPacket } from '@/shared/types/launch.ts'

/** How a stop that did not end the launch is worded; the catalog is the caller's. */
export interface StopWords {
  pending: string
  unconfirmed: string
  unknown: string
  refused: (message: string) => string
}

/**
 * The attempts at one work item, and the two writes that change them.
 *
 * Kept out of the inspector component because it is a second read with a second
 * owner: the item is Planning's record and the attempts are the execution
 * module's, so they load separately, fail separately, and a failure in one must
 * not blank the other. Joining them into a single payload would also make every
 * work-item read carry a launch history that most screens never show.
 *
 * `busy` is the inspector's, not this composable's. A launch and a transition
 * are both writes on the same item, and two independent busy flags would let an
 * operator start one while the other was still in flight.
 *
 * `readFor` says when to read: a key that changes for every answer worth a new
 * read, and is empty while there is nothing to ask about. The card keys it on
 * an item its read found, so a reference that names nothing is never asked
 * about — a stale link used to send the execution module two requests for a
 * record that does not exist.
 */
export function useWorkItemExecutions(
  reference: () => string,
  busy: Ref<boolean>,
  onChanged: () => Promise<void>,
  readFor: () => string,
) {
  const executions = ref<readonly Execution[]>([])
  const error = ref('')
  const loading = ref(false)
  const historyStale = ref(false)
  const capabilities = ref<ExecutionCapabilities | null>(null)
  const launchOpen = ref(false)
  const launchError = ref('')
  const {
    acknowledge: clearLaunchUnknown,
    busy: launchWriting,
    run: sendLaunch,
    unconfirmed: launchUnknown,
  } = useDialogWrite(reference)
  const launchDraft = ref(0)
  const historyChecked = ref(false)

  function endLaunchDraft() {
    launchOpen.value = false
    launchDraft.value++
    historyChecked.value = false
    clearLaunchUnknown()
  }

  async function checkLaunch() {
    if (!launchUnknown.value || checking.value || !launchOpen.value) return
    if (historyChecked.value) {
      endLaunchDraft()
      return
    }
    checking.value = true
    const asked = reference()
    try {
      const loaded = await load()
      if (loaded && asked === reference() && launchUnknown.value) {
        historyChecked.value = true
        launchOpen.value = false
      }
    } finally {
      checking.value = false
    }
  }
  // Only the visible draft holds the inspector's write lock. Its old request can
  // finish after navigation without unlocking a different write on the card.
  watch(
    launchWriting,
    (writing) => {
      busy.value = writing
    },
    { flush: 'sync' },
  )
  /**
   * What the last stop said when it did not end the launch: refused, or not
   * confirmed. A refusal stays visible after the refresh; an unconfirmed stop
   * needs no notice once its own attempt has ended.
   */
  const stopNotice = ref('')
  const stopUnknown = ref(false)
  const checking = ref(false)
  const stopping = useDialogWrite(reference)
  let stoppingFor: symbol | undefined
  let unconfirmedAttempt = ''
  let canRetryAfterRead = ''

  function clearStop() {
    stopNotice.value = ''
    stopUnknown.value = false
    unconfirmedAttempt = ''
    canRetryAfterRead = ''
    stopping.acknowledge()
  }

  function reconcileStop() {
    if (!unconfirmedAttempt) return
    const observed = executions.value.find((row) => row.execution_id === unconfirmedAttempt)
    if (!observed || !isLiveAttempt(observed)) {
      clearStop()
      return
    }
    if (stopUnknown.value && canRetryAfterRead && observed.presence === 'live') {
      stopNotice.value = canRetryAfterRead
      stopUnknown.value = false
      stopping.acknowledge()
    }
  }

  // A serial rather than a cancellation: a slow answer for the item that was
  // open a moment ago must not overwrite the one that is open now.
  let serial = 0
  /** The item whose attempts are on screen, so a read of the same item is a refresh. */
  let shown = ''

  /**
   * Read the attempts. The first read of an item says it is loading; every
   * later one is a refresh and leaves the list drawn until its answer lands.
   * It is re-read on every refresh of the card, and it used to replace the list
   * with "Loading…" each time, so the section collapsed to one line and grew
   * back under the operator. A refresh that fails keeps the last answer: the
   * next refresh asks again, as a chain's does.
   */
  async function load() {
    const mine = ++serial
    const asked = reference()
    const first = asked !== shown
    if (first) {
      shown = ''
      executions.value = []
      loading.value = true
      historyStale.value = false
      error.value = ''
      clearStop()
    }
    try {
      const payload = await fetchExecutionHistory(asked)
      if (mine !== serial || asked !== reference()) return false
      executions.value = payload.executions
      error.value = ''
      historyStale.value = false
      shown = asked
      reconcileStop()
      return true
    } catch (error_) {
      if (mine !== serial || asked !== reference()) return false
      if (first) error.value = error_ instanceof Error ? error_.message : String(error_)
      else historyStale.value = true
      return false
    } finally {
      if (mine === serial) loading.value = false
    }
  }

  async function checkHistory() {
    if (busy.value || checking.value || !readFor()) return
    checking.value = true
    try {
      await load()
    } finally {
      checking.value = false
    }
  }

  let launchRead = 0

  watch(
    reference,
    () => {
      endLaunchDraft()
      launchRead += 1
      if (stoppingFor) {
        stoppingFor = undefined
        busy.value = false
      }
    },
    { flush: 'sync' },
  )

  /** Each dialog uses the capabilities read for its own opening and work item. */
  async function openLaunch() {
    const mine = ++launchRead
    const asked = reference()
    const stillOpen = () => mine === launchRead && asked === reference() && launchOpen.value
    capabilities.value = null
    launchError.value = ''
    launchOpen.value = true
    try {
      const answer = await fetchExecutionCapabilities(asked)
      if (stillOpen()) capabilities.value = answer
    } catch (error_) {
      if (stillOpen()) launchError.value = error_ instanceof Error ? error_.message : String(error_)
    }
  }

  async function start(packet: LaunchPacket, refused: (message: string) => string) {
    if (busy.value || launchUnknown.value || !launchOpen.value || packet.work_item !== reference())
      return
    launchError.value = ''
    await sendLaunch(
      () => launchWorkItem(packet),
      (answer) => {
        if ('error' in answer) {
          launchError.value = refused(answer.message)
          return
        }
        endLaunchDraft()
        void Promise.allSettled([load(), onChanged()])
      },
      (error) => {
        launchError.value = refused(String(error))
      },
    )
  }

  /**
   * A refusal and an unconfirmed stop are answers, not failures: the launch is as
   * it was, or still watched and can be stopped again, and the owner is told so
   * where they pressed Stop. A stop that saw the launch end, or found it ended,
   * says nothing more: the attempt's record says how it ended. An answer that
   * lands after the card moved to another item says nothing there.
   */
  async function stop(executionId: string, words: StopWords) {
    if (busy.value || checking.value || stopUnknown.value) return
    if (!executions.value.some((row) => row.execution_id === executionId && isLiveAttempt(row)))
      return
    const asked = reference()
    const operation = Symbol()
    stoppingFor = operation
    busy.value = true
    clearStop()
    try {
      await stopping.run(
        () => stopLaunch(asked, executionId),
        (answer) => {
          if ('error' in answer) stopNotice.value = words.refused(answer.message)
          else if (answer.pending && (answer.stopped || answer.exit_code != null)) {
            stopNotice.value = words.pending
            stopUnknown.value = true
            unconfirmedAttempt = executionId
          } else if (!answer.stopped && answer.exit_code == null) {
            stopNotice.value = words.unconfirmed
            unconfirmedAttempt = executionId
          }
        },
        (error) => {
          stopNotice.value = words.refused(String(error))
        },
      )
      if (stoppingFor !== operation) return
      if (stopping.unconfirmed.value) {
        // An older history read cannot establish what this stop did.
        serial++
        stopNotice.value = words.unknown
        stopUnknown.value = true
        unconfirmedAttempt = executionId
        canRetryAfterRead = words.unconfirmed
        return
      }
      // The old record still offers Stop. Hold its lock until the execution
      // history has answered, separately from refreshing the planning card.
      await load()
      if (stoppingFor === operation) void Promise.allSettled([onChanged()])
    } finally {
      if (stoppingFor === operation) {
        stoppingFor = undefined
        busy.value = false
      }
    }
  }

  watch(
    readFor,
    (key) => {
      if (key) void load()
    },
    { immediate: true },
  )

  return {
    checkLaunch,
    historyChecked,
    launchDraft,
    capabilities,
    checkHistory,
    checking,
    error,
    executions,
    historyStale,
    launchError,
    launchOpen,
    launchUnknown,
    launchWriting,
    loading,
    openLaunch,
    start,
    stop,
    stopNotice,
    stopUnknown,
  }
}
