import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

export interface ChartSummaryLabels {
  choice: string
  summary: string
}

export function useChartSummaryLabels(choice: 'period' | 'moment' = 'period') {
  const { t } = useI18n()
  return computed<ChartSummaryLabels>(() => ({
    choice: t(choice === 'moment' ? 'chartSummary.moment' : 'chartSummary.period'),
    summary: t('chartSummary.label'),
  }))
}
