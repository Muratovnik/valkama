import { flushPromises } from '@vue/test-utils'
import { beforeEach, expect, it, vi } from 'vitest'

import { fetchDoctorReport } from '@/shared/api/doctorApi.ts'
import { messages } from '@/shared/i18n/index.ts'

import { mountHealth, report } from '../support/installationHealth.ts'

vi.mock('@/shared/api/doctorApi.ts', async (load) => ({
  ...(await load<typeof import('@/shared/api/doctorApi.ts')>()),
  fetchDoctorReport: vi.fn(),
}))

beforeEach(() => {
  vi.mocked(fetchDoctorReport).mockReset()
})

it.each(['en', 'ru'] as const)('gives a finding one thing to do in %s', async (locale) => {
  const data = structuredClone(report)
  const check = (code: string, status: 'off' | 'unknown' | 'warn', parameters = {}) => ({
    ...data.levels[0].checks[0],
    id: code,
    status,
    fix: 'Raw advice of the terminal',
    presentation: { code, parameters },
  })
  data.status = 'warn'
  data.summary = { off: 1, fail: 0, ok: 0, unknown: 1, warn: 2 }
  data.levels[0].checks = [
    check('quota-poll-no-login', 'warn'),
    check('autostart-stale', 'warn'),
    check('usage-prices-unreadable', 'unknown'),
    check('usage-organization-none', 'off', { segments: 4 }),
  ]
  vi.mocked(fetchDoctorReport).mockResolvedValueOnce(data)
  const wrapper = mountHealth(locale)
  await flushPromises()
  const actions = (code: string) => {
    const action = wrapper.get(`[data-check="${code}"] .health-action`)
    return {
      command: action.find('.doctor-command').exists(),
      press: action.find('.doctor-open-field').exists(),
      words: action.find('.health-fix').exists(),
    }
  }
  // The setting that mends it, without the sign-in command beside it.
  expect(actions('quota-poll-no-login')).toEqual({ command: false, press: true, words: true })
  expect(actions('autostart-stale')).toEqual({ command: true, press: false, words: true })
  expect(actions('usage-prices-unreadable')).toEqual({
    command: false,
    press: false,
    words: true,
  })
  // The words of what could not be read say so themselves, without a line for it above them.
  expect(wrapper.findAll('[data-check="usage-prices-unreadable"] .settings-row-hint')).toHaveLength(
    1,
  )
  // Nothing to do is said by saying nothing, not by the words of a code nobody knows.
  expect(actions('usage-organization-none')).toEqual({
    command: false,
    press: false,
    words: false,
  })
  expect(wrapper.text()).not.toContain(messages[locale].health.findingFallback.fix)
  expect(wrapper.text()).not.toContain('Raw advice of the terminal')
  wrapper.unmount()
})

it('copies the local skill repair command only after a click and reports clipboard refusal', async () => {
  const data = structuredClone(report)
  data.status = 'warn'
  data.summary = { off: 0, warn: 1, fail: 0, ok: 0, unknown: 0 }
  data.levels[0].checks = [
    {
      ...data.levels[0].checks[0],
      status: 'warn',
      presentation: {
        code: 'skill-missing',
        parameters: { client: 'claude', title: 'Claude Code' },
      },
    },
  ]
  vi.mocked(fetchDoctorReport).mockResolvedValueOnce(data)
  const writeText = vi
    .fn()
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error('permission'))
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  const wrapper = mountHealth('en')
  try {
    await flushPromises()
    expect(writeText).not.toHaveBeenCalled()
    const copy = wrapper.get('.doctor-command button')
    await copy.trigger('click')
    await flushPromises()
    expect(writeText).toHaveBeenLastCalledWith('valkama skill install --client claude')
    expect(wrapper.get('.doctor-command [role=status]').text()).toBe(messages.en.doctorView.copied)
    await copy.trigger('click')
    await flushPromises()
    expect(wrapper.get('.doctor-command [role=status]').text()).toBe(
      messages.en.doctorView.copyFailed,
    )
  } finally {
    wrapper.unmount()
    vi.unstubAllGlobals()
  }
})
