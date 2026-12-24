import { createPinia } from 'pinia'
import { defineComponent, h, ref } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import SettingsView from '@/pages/settings/SettingsView.vue'

import { fetchDoctorReport } from '@/shared/api/doctorApi.ts'
import type { DoctorReport } from '@/shared/api/doctorApi.ts'
import { roundTripPlatformRoute } from '@/shared/api/platformRoute.ts'
import { fetchModelPrices, refreshModelPrices } from '@/shared/api/pricesApi.ts'
import { fetchQuotaSettings, saveQuotaSettings } from '@/shared/api/quotaApi.ts'
import { i18n } from '@/shared/i18n/index.ts'

import { modelPrices, updatedPrices } from '../support/modelPrices.ts'

vi.mock('@/shared/api/doctorApi.ts', async (original) => ({
  ...(await original<typeof import('@/shared/api/doctorApi.ts')>()),
  fetchDoctorReport: vi.fn(),
}))
// The group beside the quota's switch reads routes of its own, which no case here is about.
vi.mock('@/shared/api/backgroundApi.ts', async (original) => ({
  ...(await original<typeof import('@/shared/api/backgroundApi.ts')>()),
  fetchCollecting: vi.fn(async () => ({ autostart: 'absent', available: false, on: false })),
}))
vi.mock('@/shared/api/quotaApi.ts', async (original) => ({
  ...(await original<typeof import('@/shared/api/quotaApi.ts')>()),
  fetchQuotaSettings: vi.fn(),
  saveQuotaSettings: vi.fn(),
}))
vi.mock('@/shared/api/pricesApi.ts', async (original) => ({
  ...(await original<typeof import('@/shared/api/pricesApi.ts')>()),
  fetchModelPrices: vi.fn(),
  refreshModelPrices: vi.fn(),
}))

function report(code: string, passed = false): DoctorReport {
  const status = passed ? 'ok' : 'warn'
  const check = {
    id: 'quota-poll',
    title: 'quota',
    detail: 'evidence',
    fix: 'operator action',
    status,
    presentation: { code, parameters: {} },
  } as const
  return {
    checked_at: '2026-12-10T09:30:00Z',
    facts: [],
    interface_version: 'valkama-doctor',
    status,
    levels: [
      {
        id: 'test',
        title: 'Test',
        status,
        checks: [
          check,
          {
            ...check,
            id: 'other',
            presentation: { code: 'quota-poll-rate-limited', parameters: {} },
          },
        ],
      },
    ],
    summary: { off: 0, ok: passed ? 2 : 0, warn: passed ? 0 : 2, fail: 0, unknown: 0 },
  }
}

/** Settings standing on Diagnostics, whose own navigation moves it. */
function mountSettings(locale: 'en' | 'ru') {
  const route = ref<Record<string, string | number | boolean>>({ section: 'diagnostics' })
  const navigate = vi.fn(
    (state: Record<string, string | number | boolean>, _mode?: 'push' | 'replace') => {
      expect(
        roundTripPlatformRoute({ module_id: 'settings', scope: { kind: 'global' }, state }).state,
      ).toEqual(state)
      route.value = state
    },
  )
  const wrapper = mount(
    defineComponent({
      render: () =>
        h(SettingsView, {
          locale,
          space: null,
          primaryWriteScopeId: null,
          section: String(route.value.section),
          query: String(route.value.query ?? ''),
          onState: navigate,
        }),
    }),
    {
      attachTo: document.body,
      global: {
        plugins: [createPinia(), i18n],
        stubs: {
          SettingsParticipation: true,
          SettingsOpening: true,
          SettingsAlerts: true,
          SettingsAccounts: true,
          SettingsKindColors: true,
        },
      },
    },
  )
  return { wrapper, navigate }
}

describe('settings field named by the doctor', () => {
  beforeEach(() => vi.resetAllMocks())
  it.each([
    ['en', 'quota-poll-failing'],
    ['ru', 'quota-poll-no-login'],
  ] as const)(
    'opens the actual switch and keeps the accepted report until recheck in %s',
    async (locale, code) => {
      i18n.global.locale.value = locale
      vi.mocked(fetchDoctorReport)
        .mockResolvedValueOnce(report(code))
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValueOnce(report('quota-poll-off', true))
      vi.mocked(fetchQuotaSettings).mockResolvedValue({ poll: true })
      let acknowledge!: () => void
      vi.mocked(saveQuotaSettings).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            acknowledge = () => resolve({ poll: false })
          }),
      )
      const { wrapper, navigate } = mountSettings(locale)
      try {
        await flushPromises()
        expect(wrapper.findAll('.doctor-open-field')).toHaveLength(1)
        await wrapper.get('.doctor-open-field').trigger('click')
        await flushPromises()
        expect(navigate).toHaveBeenLastCalledWith(
          { section: 'accounts', query: 'quota-poll' },
          'push',
        )
        expect(document.activeElement).toBe(wrapper.get('.settings-quota-switch').element)
        expect(saveQuotaSettings).not.toHaveBeenCalled()
        await wrapper.get('.settings-quota-switch').trigger('click')
        await flushPromises()
        expect(saveQuotaSettings).toHaveBeenCalledExactlyOnceWith({ poll: false })
        await wrapper.get('.quota-return').trigger('click')
        await flushPromises()
        expect(navigate).toHaveBeenLastCalledWith({ section: 'diagnostics' }, 'replace')
        expect(fetchDoctorReport).toHaveBeenCalledTimes(1)
        expect(wrapper.find('.doctor-open-field').exists()).toBe(true)
        acknowledge()
        await flushPromises()
        expect(fetchDoctorReport).toHaveBeenCalledTimes(2)
        expect(wrapper.find('.doctor-open-field').exists()).toBe(true)
        await wrapper.get('.health-head button').trigger('click')
        await flushPromises()
        expect(fetchDoctorReport).toHaveBeenCalledTimes(3)
        expect(wrapper.find('.doctor-open-field').exists()).toBe(false)
      } finally {
        wrapper.unmount()
      }
    },
  )

  it('opens the update of the prices and checks again once it has held', async () => {
    i18n.global.locale.value = 'en'
    vi.mocked(fetchDoctorReport)
      .mockResolvedValueOnce(report('usage-prices-missing'))
      .mockResolvedValueOnce(report('usage-prices', true))
    vi.mocked(fetchModelPrices).mockResolvedValue(modelPrices())
    let answer!: () => void
    vi.mocked(refreshModelPrices).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = () => resolve(updatedPrices())
        }),
    )
    const { wrapper, navigate } = mountSettings('en')
    try {
      await flushPromises()
      expect(wrapper.get('.doctor-open-field').text()).toBe('Open model prices')
      await wrapper.get('.doctor-open-field').trigger('click')
      await flushPromises()
      expect(navigate).toHaveBeenLastCalledWith(
        { section: 'prices', query: 'price-update' },
        'push',
      )
      const update = wrapper.get('.settings-prices-update')
      expect(document.activeElement).toBe(update.element)
      expect(refreshModelPrices).not.toHaveBeenCalled()
      await update.trigger('click')
      await wrapper.get('.settings-prices-return').trigger('click')
      await flushPromises()
      expect(navigate).toHaveBeenLastCalledWith({ section: 'diagnostics' }, 'replace')
      expect(fetchDoctorReport).toHaveBeenCalledTimes(1)
      answer()
      await flushPromises()
      expect(fetchDoctorReport).toHaveBeenCalledTimes(2)
      expect(wrapper.find('.doctor-open-field').exists()).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })

  // What an earlier visit read stands from the first frame, so no value arrives to wait for.
  it('gives the focus to a control that already stands', async () => {
    i18n.global.locale.value = 'en'
    vi.mocked(fetchDoctorReport).mockResolvedValue(report('usage-prices-missing'))
    vi.mocked(fetchModelPrices).mockResolvedValue(modelPrices())
    const { wrapper } = mountSettings('en')
    try {
      await flushPromises()
      for (const visit of ['first', 'second']) {
        await wrapper.get('.doctor-open-field').trigger('click')
        await flushPromises()
        const update = wrapper.get('.settings-prices-update').element
        expect(document.activeElement, visit).toBe(update)
        await wrapper.get('.settings-prices-return').trigger('click')
        await flushPromises()
      }
    } finally {
      wrapper.unmount()
    }
  })
})
