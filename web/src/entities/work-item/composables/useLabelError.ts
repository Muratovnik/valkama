import { useI18n } from 'vue-i18n'

import { workLabel } from '@/shared/api/planningText.ts'

/** Match the server's normalized label without cutting pasted text at a UTF-16 boundary. */
export function useLabelError() {
  const { t } = useI18n()
  return (value: string) => {
    const label = value.trim()
    return label && !workLabel.safeParse(label).success ? t('compose.labelLimit') : ''
  }
}
