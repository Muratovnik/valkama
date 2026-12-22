import { createPinia } from 'pinia'
import { createI18n } from 'vue-i18n'

import { mount } from '@vue/test-utils'

import InstallationHealth from '@/pages/settings/components/InstallationHealth.vue'

import type { DoctorReport } from '@/shared/api/doctorApi.ts'
import { messages } from '@/shared/i18n/index.ts'

export const report: DoctorReport = {
  checked_at: '2026-08-24T08:30:00Z',
  facts: [],
  interface_version: 'valkama-doctor',
  levels: [
    {
      checks: [
        {
          detail: 'Schema 5 is supported by this build',
          fix: '',
          id: 'store-schema',
          presentation: {
            code: 'store-schema-supported',
            parameters: { path: 'C:\\private\\valkama.sqlite3', stored: 5 },
          },
          status: 'ok',
          title: 'Store schema raw title',
        },
      ],
      id: 'installation',
      status: 'ok',
      title: 'Installation raw title',
    },
  ],
  status: 'ok',
  summary: { off: 0, fail: 0, ok: 1, unknown: 0, warn: 0 },
}

export function mountHealth(locale = 'en') {
  const i18n = createI18n({ legacy: false, locale, fallbackLocale: 'en', messages })
  return mount(InstallationHealth, { global: { plugins: [createPinia(), i18n] } })
}

export function reportWithMissingPrices(): DoctorReport {
  const data = structuredClone(report)
  data.status = 'warn'
  data.summary.warn = 1
  data.levels[0].status = 'warn'
  data.levels[0].checks.push({
    detail: 'Example technical details',
    fix: 'Update PRICE_BOOK.',
    id: 'usage-prices',
    presentation: { code: 'usage-prices-missing', parameters: { count: 1 } },
    status: 'warn',
    title: 'Usage prices',
  })
  return data
}
