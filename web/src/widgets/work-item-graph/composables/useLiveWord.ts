/**
 * The word a card says for its live work, one for each sign it draws (`signOf`):
 * «working», «asking» for a session stopped in the middle of a turn for a person, «held»,
 * «waiting» for one whose turn is over, or «silent since» the session's last sign of life.
 * Silence proves nothing, so a silent session is not called ended; the graph says what the
 * session's panel says.
 */
import { useI18n } from 'vue-i18n'

import type { LiveWork } from '@/widgets/work-item-graph/utils/graphGeometry.ts'
import { signOf } from '@/widgets/work-item-graph/utils/graphLiveWork.ts'

import { noticeTimeFormat } from '@/shared/lib/liveSign.ts'

/**
 * «Silent since» names the day alone: a session is called silent only after a
 * day without a sign, so the hour adds nothing a reader acts on, and it made
 * the word too long to stand beside a holder's name on a card.
 */
const QUIET_DAY = { month: 'short', day: '2-digit' } as const

export function useLiveWord() {
  const { d, t } = useI18n()
  return (live: LiveWork, detailed = false): string => {
    if (live.state === 'quiet')
      return t('graph.live.quiet', { since: d(new Date(live.quiet_since), QUIET_DAY) })
    if (live.state === 'waiting' && live.asks && live.wait_reason) {
      if (!detailed) return t(`liveWork.waitShort.${live.wait_reason}`)
      const state = t(`liveWork.waitReason.${live.wait_reason}`)
      return live.asked_at
        ? t('liveWork.noticeAt', { state, time: d(new Date(live.asked_at), noticeTimeFormat) })
        : state
    }
    return t(`graph.live.${signOf(live)}`)
  }
}
