/**
 * The tile of the context composition on the rail, made as the tile of the tokens by kind is: the
 * class with the most tokens and its share of them, how many classes the period's context held,
 * and each class's share as a small bar, «Not attributed» in it in the hue of what is apart. It
 * reads the page's context read (`useContextRead`) and stands at it as every tile does
 * (`useRailTiles`): no words of its own while the first read waits, «No data» for a period
 * that held no context, a read that failed says so, and while a read again is under way the
 * words on show stay.
 */
import { computed } from 'vue'

import type { ContextRead } from '@/pages/analytics/composables/useContextRead.ts'
import { useContextWords } from '@/pages/analytics/composables/useContextWords.ts'
import { reading, standing } from '@/pages/analytics/composables/useRailTiles.ts'
import type { RailTileModel } from '@/pages/analytics/composables/useRailTiles.ts'
import { useSpendingWords } from '@/pages/analytics/composables/useSpendingWords.ts'
import { contextComposition } from '@/pages/analytics/utils/contextLines.ts'

import { rankSlots } from '@/shared/lib/seriesColors.ts'

export function useContextTile(read: () => ContextRead) {
  const { className, t } = useContextWords()
  const words = useSpendingWords()

  return computed<RailTileModel>(() => {
    const shown = read()
    if (shown.status === 'loading') return reading()
    if (shown.status === 'failed') return standing('failed', t('analytics.rail.failed'))
    const noData = standing('empty', t('analytics.rail.noData'))
    if (shown.status === 'no-period') return noData
    const { classes, unattributed, total } = contextComposition(shown.usage)
    const [first] = classes
    if (!first || total.tokens <= 0) return { ...noData, busy: shown.refreshing }
    const shareOf = (tokens: number) => tokens / total.tokens
    const slots = rankSlots(classes.map((line) => line.klass))
    const parts = [
      ...classes.map((line) => ({
        key: line.klass,
        share: shareOf(line.figures.tokens),
        slot: slots.get(line.klass) ?? ('other' as const),
      })),
      ...(unattributed.figures.tokens > 0
        ? [
            {
              key: 'unattributed',
              share: shareOf(unattributed.figures.tokens),
              slot: 'apart' as const,
            },
          ]
        : []),
    ]
    const said = [
      ...classes.map(
        (line) => `${className(line.klass)} ${words.share(shareOf(line.figures.tokens))}`,
      ),
      ...(unattributed.figures.tokens > 0
        ? [`${className('unattributed')} ${words.share(shareOf(unattributed.figures.tokens))}`]
        : []),
    ]
    return {
      ...standing('ready', className(first.klass)),
      quiet: false,
      aside: words.share(shareOf(first.figures.tokens)),
      figure: String(classes.length),
      count: t('analytics.context.count', { count: classes.length }, classes.length),
      busy: shown.refreshing,
      shares: {
        label: t('analytics.rail.shares', {
          measure: t('analytics.context.tokens'),
          parts: said.join(', '),
        }),
        parts,
      },
    }
  })
}
