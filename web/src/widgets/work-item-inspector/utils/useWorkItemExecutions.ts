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
  unconfirmed: string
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
  const capabilities = ref<ExecutionCapabilities | null>(null)
  const launchOpen = ref(false)
  const launchError = ref('')
  const {
    acknowledge: acknowledgeLaunchUnknown,
    busy: launchWriting,
    run: sendLaunch,
    unconfirmed: launchUnknown,
  } = useDialogWrite(() => launchOpen.value && reference())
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
   * confirmed. Empty once a stop ends it, another item is shown, or no attempt is
   * live any more, since a launch that ended is no longer still being watched.
   */
  const stopNotice = ref('')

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
      loading.value = true
      error.value = ''
      stopNotice.value = ''
    }
    try {
      const payload = await fetchExecutionHistory(asked)
      if (mine !== serial) return
      executions.value = payload.executions
      error.value = ''
      shown = asked
      if (!payload.executions.some((attempt) => isLiveAttempt(attempt))) stopNotice.value = ''
    } catch (error_) {
      if (mine !== serial || !first) return
      executions.value = []
      error.value = error_ instanceof Error ? error_.message : String(error_)
    } finally {
      if (mine === serial) loading.value = false
    }
  }

  /** Read when the dialog opens: what a client accepts does not change while it is. */
  async function openLaunch() {
    launchError.value = ''
    launchOpen.value = true
    try {
      capabilities.value = await fetchExecutionCapabilities(reference())
    } catch (error_) {
      launchError.value = error_ instanceof Error ? error_.message : String(error_)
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
        launchOpen.value = false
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
  async function stop(words: StopWords) {
    if (busy.value) return
    busy.value = true
    stopNotice.value = ''
    try {
      const asked = reference()
      const answer = await stopLaunch(asked)
      if (asked !== reference()) return
      if ('error' in answer) stopNotice.value = words.refused(answer.message)
      else if (!answer.stopped && answer.exit_code == null) stopNotice.value = words.unconfirmed
      await Promise.all([load(), onChanged()])
    } catch (error_) {
      error.value = error_ instanceof Error ? error_.message : String(error_)
    } finally {
      busy.value = false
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
    acknowledgeLaunchUnknown,
    capabilities,
    error,
    executions,
    launchError,
    launchOpen,
    launchUnknown,
    launchWriting,
    loading,
    openLaunch,
    start,
    stop,
    stopNotice,
  }
}
