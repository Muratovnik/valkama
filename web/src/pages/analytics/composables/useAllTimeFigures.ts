import { useI18n } from 'vue-i18n'

import { saysAnything, useUsageWords } from '@/widgets/work-item-inspector/utils/useUsageWords.ts'

import type { ItemUsage, SessionUsage } from '@/shared/api/planningUsageApi.ts'

/** Task and session totals keep their label widths even when a read fails. */
export function useAllTimeFigures() {
  const { t } = useI18n()
  const { agentTime, itemCost } = useUsageWords()

  return (
    usage: ItemUsage | SessionUsage | null | undefined,
    failed: boolean,
    extra: { key: string; name: string; text: string }[] = [],
  ) => {
    const mcpOnly = Boolean(
      usage?.mcp?.writes && !saysAnything({ ...usage, seconds: usage.agent_seconds }),
    )
    const each =
      mcpOnly && usage?.mcp
        ? [
            { key: 'mcp', name: t('mcpActivity.writes'), text: String(usage.mcp.writes) },
            { key: 'coverage', name: t('mcpActivity.coverage'), text: t('mcpActivity.noMeter') },
          ]
        : [
            {
              key: 'agents',
              name: t('workItem.usage.allAgents'),
              text: usage ? agentTime(usage) || t('workItem.usage.onTheSide') : '',
            },
            ...extra,
            {
              key: 'cost',
              name: t('workItem.usage.cost'),
              text: usage ? itemCost(usage) || t('analytics.figures.noPrice') : '',
            },
          ]
    return {
      mcpOnly,
      figures:
        failed && !usage
          ? [{ key: 'failed', name: t('analytics.detail.allTimeFailed'), text: '' }]
          : each,
      names: each.map((row) => row.name),
    }
  }
}
