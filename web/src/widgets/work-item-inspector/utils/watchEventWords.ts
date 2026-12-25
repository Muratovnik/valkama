/**
 * A watch's history event in the reader's words, from the watch its line names, which the server
 * gives the event (`watch`): a watch set says what it waits for and what it does, an ended one
 * how it ended and the note a signal carried. The line itself, which names the watch by its id
 * and says the rest in English, stays in the record for the search; it is shown only for an event
 * whose watch is gone, or one that ended before the store kept its outcome's key.
 */
import { watchActionWord } from '@/shared/api/watchModel.ts'
import type { WatchEvent } from '@/shared/api/watchModel.ts'
import type { MomentWords, Say, StateWords } from '@/shared/lib/composedText.ts'
import { watchConditionText } from '@/shared/lib/watchConditionText.ts'
import { watchOutcomeText } from '@/shared/lib/watchOutcomeText.ts'

interface WatchRecord {
  detail: string
  action?: string
  watch?: WatchEvent
}

export function watchEventWords(
  event: WatchRecord,
  say: Say,
  state: StateWords,
  moment: MomentWords,
): string {
  const { watch } = event
  if (!watch) return event.detail
  if (event.action === 'watch_set') {
    const condition = watchConditionText(watch.condition, say, state, moment)
    return say('history.watch.set', {
      condition,
      action: say(`history.watch.action.${watchActionWord(watch.action)}`, {
        action: watch.action,
      }),
    })
  }
  if (watch.outcome === null) return event.detail
  const outcome = watchOutcomeText(watch.outcome, say, state, moment)
  return watch.note ? say('history.watch.note', { outcome, note: watch.note }) : outcome
}
