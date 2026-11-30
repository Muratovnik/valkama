/**
 * An executor's figures of all time in a value's side panel: the session's agents' time, then
 * beside it, under its own word, how long its agents waited for their own background work after a
 * turn ended, then the cost. They come from the read the card's Agents tab makes of the same
 * session (`useSessionUsage`), in that tab's words, so the panel and the tab never say two
 * figures for one session. The background is the sum over the session's runs, as its agents'
 * time is; it is no part of that time or of any figure of the page, and the block's «ⓘ» says
 * what it is. None is said as «No background», so the block keeps its rows whatever the answer.
 * Read again when the page's read is. The figures keep their rows while the read waits, with no
 * words yet, and one row says so when it failed. A value that is no session, and work with no
 * executor, have no figures and ask nothing.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { useSessionUsage } from '@/widgets/work-item-inspector/utils/useSessionUsage.ts'
import { useUsageWords } from '@/widgets/work-item-inspector/utils/useUsageWords.ts'

export function useSessionAllTime(options: {
  /** When the page's answer was asked for: a new one reads this again. */
  readAt: () => Date
  /** The session, by its id; null for a value that is no session. */
  session: () => string | null
}) {
  const { t } = useI18n()
  const { agentTime, background, itemCost } = useUsageWords()
  const sessions = () => {
    const session = options.session()
    return session === null ? [] : [session]
  }
  const read = useSessionUsage(sessions, () => options.readAt().getTime())

  function figures(session: string) {
    const usage = read.answers.value.get(session) ?? null
    if (!usage && !read.waiting.value.has(session))
      return [{ key: 'failed', name: t('analytics.detail.allTimeFailed'), text: '' }]
    return [
      {
        key: 'agents',
        name: t('workItem.usage.allAgents'),
        text: usage ? agentTime(usage) || t('workItem.usage.onTheSide') : '',
      },
      {
        key: 'background',
        name: t('workItem.usage.background'),
        text: usage ? background(usage) || t('analytics.figures.noBackground') : '',
      },
      {
        key: 'cost',
        name: t('workItem.usage.cost'),
        text: usage ? itemCost(usage) || t('analytics.figures.noPrice') : '',
      },
    ]
  }

  return computed(() => {
    const session = options.session()
    if (session === null) return null
    return {
      title: t('analytics.detail.allTime'),
      figures: figures(session),
      about: [t('workItem.usage.backgroundNote')],
    }
  })
}
