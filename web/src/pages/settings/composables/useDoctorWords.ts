import { useI18n } from 'vue-i18n'

import { findingParameters } from '@/pages/settings/utils/doctorParameters.ts'

import type { DoctorCheck, DoctorFact } from '@/shared/api/doctorApi.ts'
import { useMoment } from '@/shared/lib/useMoment.ts'

type Part = 'title' | 'answer' | 'detail' | 'fix'

/**
 * What a line of the installation report says in the reader's language: `title` what it found, or
 * what was asked about, whose `answer` stands apart from it; `detail` what follows from it, `fix`
 * the one thing to do. `answer` and `fix` are empty where there is none.
 */
export function useDoctorWords() {
  const i18n = useI18n()
  const { n, t } = i18n
  const te = (key: string) => i18n.te(key)
  const moment = useMoment()

  return function words(check: DoctorCheck | DoctorFact, part: Part): string {
    const { code, parameters } = check.presentation
    if (code === 'planning-write-identity' && part === 'detail') {
      const { writes, days } = parameters
      if (Array.isArray(writes) && writes.length === 0) return t('doctorView.noWrites', { days })
    }
    if (code === 'transcript-archive-attention' && part === 'fix') {
      // The server groups three independent conditions under one warning.
      return ['lost', 'orphans', 'pending']
        .filter((name) => {
          const count = parameters[name]
          return typeof count === 'number' && count > 0
        })
        .map((name) => t(`health.finding.${code}.advice.${name}`))
        .join(' ')
    }
    if (te(`health.finding.${code}.${part}`))
      return t(
        `health.finding.${code}.${part}`,
        findingParameters(check, { moment, n: (value) => n(value), t, te }),
      )
    if (part === 'answer') return ''
    // A code this build has words for and no advice asks for nothing.
    if (part === 'fix' && (te(`health.finding.${code}.title`) || !('fix' in check) || !check.fix))
      return ''
    return t(`health.findingFallback.${part}`)
  }
}
