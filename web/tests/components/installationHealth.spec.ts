import { flushPromises } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchDoctorReport, validateDoctorReport } from '@/shared/api/doctorApi.ts'
import type { DoctorReport } from '@/shared/api/doctorApi.ts'
import { messages } from '@/shared/i18n/index.ts'

import { mountHealth, report, reportWithMissingPrices } from '../support/installationHealth.ts'

vi.mock('@/shared/api/doctorApi.ts', async (load) => ({
  ...(await load<typeof import('@/shared/api/doctorApi.ts')>()),
  fetchDoctorReport: vi.fn(),
}))

describe('InstallationHealth resource state', () => {
  beforeEach(() => {
    vi.mocked(fetchDoctorReport).mockReset()
  })

  it('keeps a canonical doctor path out of the generic panel payload and rendered copy', async () => {
    vi.mocked(fetchDoctorReport).mockResolvedValueOnce(report)
    const wrapper = mountHealth()
    expect(wrapper.get('[data-form="settings"]').attributes('aria-hidden')).toBe('true')
    await flushPromises()
    expect(wrapper.find('[data-form="settings"]').exists()).toBe(false)

    expect(wrapper.find('.health-summary').exists()).toBe(true)
    expect(wrapper.text()).not.toContain('C:\\private\\valkama.sqlite3')
  })

  it('retains the accepted report when a background recheck fails', async () => {
    vi.mocked(fetchDoctorReport)
      .mockResolvedValueOnce(report)
      .mockRejectedValueOnce(new Error('private transport failure'))
    const wrapper = mountHealth()
    await flushPromises()
    await wrapper.get('button').trigger('click')
    await flushPromises()

    expect(wrapper.find('.health-summary').exists()).toBe(true)
    expect(wrapper.get('.platform-state-banner').text()).toContain('Showing previously loaded data')
    expect(wrapper.get('.platform-state-banner').text()).toContain('The new check failed.')
    expect(wrapper.text()).not.toContain('private transport failure')
  })

  it('uses the common state panel for a cold-load failure', async () => {
    vi.mocked(fetchDoctorReport).mockRejectedValueOnce(new Error('C:\\private\\failure.log'))
    const wrapper = mountHealth()
    await flushPromises()

    expect(wrapper.find('.platform-state-panel[data-tone="danger"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('The health report could not be loaded')
    expect(wrapper.text()).not.toContain('C:\\private\\failure.log')
  })
  it.each(['en', 'ru'])(
    'keeps inactive journal sources outside required failures in %s',
    async (locale) => {
      const data = structuredClone(report)
      data.status = 'fail'
      data.summary = { off: 2, fail: 1, ok: 0, unknown: 0, warn: 0 }
      data.levels[0].status = 'fail'
      data.levels[0].checks = [
        ...['claude-journal-telemetry', 'codex-rollout-telemetry'].map((adapter) => ({
          id: `adapter-${adapter}`,
          title: adapter,
          status: 'off' as const,
          detail: `Raw ${adapter} source_not_configured`,
          fix: 'VALKAMA_CODEX_ROLLOUT_ROOT',
          presentation: { code: 'adapter-unconfigured', parameters: { adapter } },
        })),
        {
          id: 'schema',
          title: 'Schema incompatible',
          status: 'fail',
          detail: 'Stored schema too new',
          fix: 'Use newer build',
          presentation: { code: 'store-schema-newer', parameters: { stored: 99, supported: 5 } },
        },
      ]
      vi.mocked(fetchDoctorReport).mockResolvedValueOnce(data)
      const wrapper = mountHealth(locale)
      await flushPromises()
      const findings = wrapper.findAll('.health-attention .health-finding')
      expect(findings).toHaveLength(1)
      expect(findings[0].get('.health-finding-state').attributes('data-state')).toBe('unavailable')
      const optional = wrapper.get('.health-optional')
      const toggle = optional.get('button')
      expect(toggle.attributes('aria-expanded')).toBe('false')
      expect(toggle.text()).toContain(
        locale === 'en' ? 'Claude local journal' : 'Локальный журнал Claude',
      )
      expect(toggle.text()).toContain(
        locale === 'en' ? 'Codex rollout telemetry' : 'Телеметрия Codex rollout',
      )
      expect(optional.text()).not.toContain('VALKAMA_CODEX_ROLLOUT_ROOT')
      await toggle.trigger('click')
      const technical = optional.get('.health-technical button')
      await technical.trigger('click')
      expect(optional.text()).toContain('VALKAMA_CODEX_ROLLOUT_ROOT')
    },
  )
  it.each([
    ['en', 'old-adapter'],
    ['ru', 'old-adapter'],
    ['en', 'constructor'],
    ['ru', '__proto__'],
  ])('names a refused adapter record in %s called %s', async (locale, adapter) => {
    const data = structuredClone(report)
    data.status = 'warn'
    data.summary = { off: 0, fail: 0, ok: 0, unknown: 0, warn: 1 }
    data.levels[0].status = 'warn'
    data.levels[0].checks = [
      {
        id: `adapter-record-${adapter}`,
        title: `Adapter record ${adapter}`,
        status: 'warn',
        detail: `${adapter}.json: unknown field(s): permissions`,
        fix: 'valkama adapter install',
        presentation: { code: 'adapter-record-refused', parameters: { adapter } },
      },
    ]
    vi.mocked(fetchDoctorReport).mockResolvedValueOnce(data)
    const wrapper = mountHealth(locale)
    await flushPromises()
    const finding = wrapper.get('.health-finding')
    expect(finding.get('.health-finding-state').text()).toContain(adapter)
    expect(finding.get('.health-detail').text()).toContain(
      locale === 'en' ? 'adapter contract' : 'контракту адаптера',
    )
    expect(finding.get('.health-action').text()).toContain(
      locale === 'en' ? 'reinstall' : 'переустановите',
    )
  })

  it.each([
    {
      locale: 'en' as const,
      titles: [
        'No quota arrives from the status line',
        'Quota from the Claude Code mod — Not connected',
      ],
      detail: 'in the last 3 days',
      command: '/plugin install valkama-quota --marketplace Muratovnik/valkama',
    },
    {
      locale: 'ru' as const,
      titles: [
        'Квота из строки состояния не приходит',
        'Квота из мода Claude Code — Не подключена',
      ],
      detail: 'Показаний не было 3 дн.',
      command: '/plugin install valkama-quota --marketplace Muratovnik/valkama',
    },
  ])(
    'says what a quota source finding means in $locale',
    async ({ locale, titles, detail, command }) => {
      const data = structuredClone(report)
      data.status = 'warn'
      data.summary = { off: 0, fail: 0, ok: 0, unknown: 0, warn: 2 }
      data.levels[0] = { id: 'capabilities', status: 'warn', title: 'Capabilities', checks: [] }
      data.levels[0].checks = [
        {
          id: 'quota-statusline',
          title: 'Status line quota source',
          status: 'warn',
          detail: 'silent: `valkama statusline` is Claude Code status line',
          fix: 'Work in a Claude Code terminal session',
          presentation: {
            code: 'quota-statusline-silent',
            parameters: { settings: 'C:\\private\\settings.json', last: '', days: 3 },
          },
        },
        {
          id: 'quota-mod',
          title: 'Mod quota source',
          status: 'warn',
          detail: 'off: the mod is not installed',
          fix: 'Install and enable it',
          presentation: {
            code: 'quota-mod-off',
            parameters: { config: 'C:\\private\\.claude', mod: 'valkama-quota', state: 'absent' },
          },
        },
      ]
      vi.mocked(fetchDoctorReport).mockResolvedValueOnce(data)
      const wrapper = mountHealth(locale)
      await flushPromises()
      const findings = wrapper.findAll('.health-finding')
      expect(findings.map((finding) => finding.get('.health-finding-title').text())).toEqual(titles)
      expect(findings[0].get('.health-detail').text()).toContain(detail)
      expect(findings[1].get('.doctor-command code').text()).toBe(command)
      expect(wrapper.text()).not.toContain(messages[locale].health.findingFallback.detail)
      expect(wrapper.text()).not.toContain('C:\\private')
    },
  )

  it.each(['ru', 'en'])(
    'keeps reference facts separate from the health result in %s',
    async (locale) => {
      const data = structuredClone(report)
      data.facts = [
        {
          id: 'delivery',
          title: 'Raw count',
          detail: 'Raw technical text',
          presentation: { code: 'hook-delivery', parameters: { count: 17, days: 2 } },
        },
      ]
      vi.mocked(fetchDoctorReport).mockResolvedValueOnce(data)
      const wrapper = mountHealth(locale)
      await flushPromises()
      expect(wrapper.find('.health-attention').exists()).toBe(false)
      expect(wrapper.get('.health-passed-row').isVisible()).toBe(true)
      const facts = wrapper.get('.health-facts')
      expect(facts.get('button').attributes('aria-expanded')).toBe('false')
      await facts.get('button').trigger('click')
      expect(facts.text()).toContain('17')
      expect(facts.find('[data-tone]').exists()).toBe(false)
      expect(wrapper.get('h2').text()).toBe(messages[locale as 'ru' | 'en'].health.overall.ok)
    },
  )

  it.each(['en', 'ru'] as const)(
    'shows inactive sources under a healthy or a warning verdict in %s',
    async (locale) => {
      const data = structuredClone(report)
      const source = {
        ...data.levels[0].checks[0],
        id: 'journal',
        status: 'off' as const,
        presentation: {
          code: 'adapter-unconfigured',
          parameters: { adapter: 'claude-journal-telemetry' },
        },
      }
      data.levels[0].checks.push(source, {
        ...source,
        id: 'quota-poll',
        presentation: { code: 'quota-poll-off', parameters: {} },
      })
      data.summary.off = 2
      data.facts = [
        {
          id: 'writes',
          title: 'Writes',
          detail: 'Internal',
          presentation: {
            code: 'planning-write-identity',
            parameters: { writes: [], days: 7, unclaimed_pairs: 0 },
          },
        },
      ]
      vi.mocked(fetchDoctorReport).mockResolvedValueOnce(data)
      const wrapper = mountHealth(locale)
      await flushPromises()
      expect(wrapper.get('.health-result [data-tone]').attributes('data-tone')).toBe('success')
      expect(wrapper.find('.health-attention').exists()).toBe(false)
      const optional = wrapper.get('.health-optional')
      const quotaOff =
        locale === 'en' ? 'Automatic quota checks — Off' : 'Автопроверка квоты — Выключена'
      expect(optional.get('button').attributes('aria-expanded')).toBe('false')
      expect(optional.get('button').text()).toContain(quotaOff)
      expect(wrapper.get('.health-passed').text()).not.toContain(quotaOff)
      await wrapper.get('.health-facts button').trigger('click')
      expect(wrapper.get('.health-facts').text()).toContain(
        locale === 'en' ? 'No writes' : 'записей не было',
      )
      const next = structuredClone(data)
      next.status = 'warn'
      next.summary.warn = 1
      const write = { state: 'confirmed', source: 'codex-meta', count: 3 }
      next.facts[0].presentation.parameters.writes = [write]
      next.levels[0].status = 'warn'
      next.levels[0].checks.push({
        ...source,
        id: 'skill',
        status: 'warn',
        presentation: { code: 'skill-outdated', parameters: { client: 'codex', title: 'Codex' } },
      })
      vi.mocked(fetchDoctorReport).mockResolvedValueOnce(next)
      await wrapper.get('.health-head button').trigger('click')
      await flushPromises()
      expect(wrapper.get('.health-result [data-tone]').attributes('data-tone')).toBe('warning')
      expect(wrapper.findAll('.health-attention .health-finding')).toHaveLength(1)
      expect(wrapper.get('.health-facts').text()).toContain(
        locale === 'en'
          ? 'Confirmed author · Codex metadata · 3'
          : 'Автор подтверждён · Метаданные Codex · 3',
      )
      expect(wrapper.get('.doctor-command code').text()).toBe(
        'valkama skill install --client codex',
      )
      const invalid = structuredClone(next)
      const skill = invalid.levels[0].checks.find((check) => check.id === 'skill')
      if (!skill) throw new Error('Missing skill check')
      skill.presentation.parameters.client = 'claude --extra'
      vi.mocked(fetchDoctorReport).mockResolvedValueOnce(invalid)
      await wrapper.get('.health-head button').trigger('click')
      await flushPromises()
      expect(wrapper.find('.doctor-command').exists()).toBe(false)
      expect(wrapper.get('.health-optional button').attributes('aria-expanded')).toBe('false')
      await wrapper.get('.health-optional button').trigger('click')
      const details = wrapper.get('.health-optional').text()
      expect(details).toContain('Claude Code')
      expect(details).toContain(locale === 'en' ? 'Accounts and quota' : 'Аккаунты и квота')
      wrapper.unmount()
    },
  )

  it('explains incomplete cost estimates and keeps the code remedy in technical details', async () => {
    vi.mocked(fetchDoctorReport).mockResolvedValueOnce(reportWithMissingPrices())
    const wrapper = mountHealth()
    await flushPromises()
    const prices = wrapper.get('[data-check="usage-prices"]')
    expect(prices.text()).toContain('The token totals include it.')
    expect(prices.text()).toContain('Update the model prices or set your own.')
    expect(prices.text()).not.toContain('PRICE_BOOK')
    await prices.get('.health-technical button').trigger('click')
    expect(prices.text()).toContain('Update PRICE_BOOK.')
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
    expect(wrapper.findAll('[data-check="usage-prices-unreadable"] .health-detail')).toHaveLength(1)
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

  it('keeps the previous counts and its timestamp while the headline reports a recheck', async () => {
    vi.mocked(fetchDoctorReport).mockResolvedValueOnce(report)
    let finish!: (value: DoctorReport) => void
    vi.mocked(fetchDoctorReport).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    const wrapper = mountHealth('ru')
    await flushPromises()
    const previous = wrapper.get('.health-checked').text()
    await wrapper.get('.health-head button').trigger('click')
    expect(wrapper.get('h2').text()).toBe(messages.ru.doctorView.refreshing)
    expect(wrapper.get('.health-checked').text()).toBe(previous)
    expect(wrapper.get('.health-head button').attributes('disabled')).toBeDefined()
    expect(wrapper.findAll('.health-passed-row')).toHaveLength(1)
    finish(report)
    await flushPromises()
    expect(wrapper.get('h2').text()).toBe(messages.ru.health.overall.ok)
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
      expect(wrapper.get('.doctor-command [role=status]').text()).toBe(
        messages.en.doctorView.copied,
      )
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

  it('sends the reason a refused report is rejected to the developer console', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const refused = {
      ...report,
      levels: [
        {
          ...report.levels[0],
          checks: [
            {
              ...report.levels[0].checks[0],
              presentation: {
                code: 'store-schema-supported',
                parameters: { stored: Number.NaN },
              },
            },
          ],
        },
      ],
    }
    vi.mocked(fetchDoctorReport).mockImplementationOnce(async () => validateDoctorReport(refused))
    try {
      const wrapper = mountHealth()
      await flushPromises()

      expect(wrapper.find('.platform-state-panel[data-tone="danger"]').exists()).toBe(true)
      expect(consoleError).toHaveBeenCalledWith(
        expect.objectContaining({
          message: expect.stringContaining('presentation.parameters.stored: unknown value'),
        }),
      )
    } finally {
      consoleError.mockRestore()
    }
  })
})
